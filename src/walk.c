#include "walk.h"
#include <sys/types.h>
#include <sys/stat.h>
#include <fts.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>

#ifdef __APPLE__
#ifndef SF_DATALESS
#define SF_DATALESS 0x40000000
#endif
#define IS_DATALESS(st) (((st)->st_flags & SF_DATALESS) != 0)
#else
#define IS_DATALESS(st) 0
#endif

// --- Ensemble d'inodes, pour ne compter qu'une fois un fichier à plusieurs liens ---
typedef struct { uint64_t *slots; size_t cap, used; } InoSet;

static bool ino_seen(InoSet *s, uint64_t ino) {
    if (ino == 0) return false;
    if (s->used * 2 >= s->cap) {
        size_t ncap = s->cap ? s->cap * 2 : 4096;
        uint64_t *n = calloc(ncap, sizeof *n);
        if (!n) return false;
        for (size_t i = 0; i < s->cap; i++) {
            if (!s->slots[i]) continue;
            size_t h = (size_t)(s->slots[i] * 11400714819323198485ull) & (ncap - 1);
            while (n[h]) h = (h + 1) & (ncap - 1);
            n[h] = s->slots[i];
        }
        free(s->slots);
        s->slots = n;
        s->cap = ncap;
    }
    size_t h = (size_t)(ino * 11400714819323198485ull) & (s->cap - 1);
    while (s->slots[h]) {
        if (s->slots[h] == ino) return true;
        h = (h + 1) & (s->cap - 1);
    }
    s->slots[h] = ino;
    s->used++;
    return false;
}

static int64_t disk_bytes(const struct stat *st, InoSet *seen) {
    if (S_ISREG(st->st_mode) && st->st_nlink > 1 && ino_seen(seen, (uint64_t)st->st_ino)) return 0;
    return (int64_t)st->st_blocks * 512;
}

static FTS *open_walk(const char *path) {
    char *argv[2] = { (char *)path, NULL };
    return fts_open(argv, FTS_PHYSICAL | FTS_XDEV | FTS_NOCHDIR, NULL);
}

int64_t rc_size(const char *path, volatile bool *cancel) {
    FTS *f = open_walk(path);
    if (!f) return 0;
    InoSet seen = {0};
    int64_t total = 0;
    FTSENT *e;
    while ((e = fts_read(f))) {
        if (cancel && *cancel) break;
        if (e->fts_info == FTS_DP || e->fts_info == FTS_NS || e->fts_info == FTS_ERR ||
            e->fts_info == FTS_DNR || e->fts_info == FTS_DC) continue;
        total += disk_bytes(e->fts_statp, &seen);
        // Dossier resté dans iCloud : l'ouvrir le téléchargerait.
        if (e->fts_info == FTS_D && IS_DATALESS(e->fts_statp)) fts_set(f, e, FTS_SKIP);
    }
    fts_close(f);
    free(seen.slots);
    return total;
}

// --- Arborescence ---
static RCNode *node_new(const char *name, bool dir) {
    RCNode *n = calloc(1, sizeof *n);
    n->name = strdup(name);
    n->isDir = dir;
    return n;
}

void rc_free(RCNode *n) {
    if (!n) return;
    for (int i = 0; i < n->count; i++) rc_free(n->kids[i]);
    free(n->kids);
    free(n->name);
    free(n);
}

static void node_add(RCNode *p, RCNode *c) {
    if (p->count == p->cap) {
        p->cap = p->cap ? p->cap * 2 : 8;
        p->kids = realloc(p->kids, (size_t)p->cap * sizeof *p->kids);
    }
    p->kids[p->count++] = c;
}

// Les paquets (apps, VM, photothèques) se manipulent d'un bloc dans le Finder.
static bool is_package(const char *name) {
    static const char *ext[] = { ".app", ".pvm", ".utm", ".vmwarevm", ".photoslibrary", ".fcpbundle",
        ".logicx", ".band", ".imovielibrary", ".tvlibrary", ".musiclibrary", ".xcarchive", ".sparsebundle", NULL };
    const char *dot = strrchr(name, '.');
    if (!dot) return false;
    for (int i = 0; ext[i]; i++) if (strcasecmp(dot, ext[i]) == 0) return true;
    return false;
}

RCNode *rc_tree(const char *path, int64_t min, RCWatch w, int64_t *denied) {
    FTS *f = open_walk(path);
    if (!f) return NULL;
    InoSet seen = {0};
    RCNode *root = NULL;
    FTSENT *e;
    int64_t files = 0, bytes = 0, refused = 0;
    bool cancelled = false;
    while ((e = fts_read(f))) {
        if (w.cancel && *w.cancel) { cancelled = true; break; }
        RCNode *parent = e->fts_level > 0 ? e->fts_parent->fts_pointer : NULL;
        switch (e->fts_info) {
        case FTS_D: {
            RCNode *n = node_new(e->fts_level == 0 ? path : e->fts_name, true);
            n->size = disk_bytes(e->fts_statp, &seen);
            bytes += n->size;
            e->fts_pointer = n;
            if (e->fts_level == 0) root = n;
            if (IS_DATALESS(e->fts_statp)) fts_set(f, e, FTS_SKIP);
            break;
        }
        case FTS_DNR:   // dossier refusé (déjà vu en FTS_D)
            refused++;
            /* fallthrough */
        case FTS_DP: {
            RCNode *n = e->fts_pointer;
            if (!n || !parent) break;
            e->fts_pointer = NULL;
            parent->size += n->size;
            if (n->size >= min) {
                if (is_package(n->name)) {
                    for (int i = 0; i < n->count; i++) rc_free(n->kids[i]);
                    n->count = 0;
                    n->isDir = false;
                }
                node_add(parent, n);
            } else rc_free(n);
            break;
        }
        case FTS_DC: case FTS_ERR: case FTS_NS:
            break;
        default: {
            int64_t s = disk_bytes(e->fts_statp, &seen);
            bytes += s;
            if (!parent) break;
            parent->size += s;
            if (s >= min) {
                RCNode *n = node_new(e->fts_name, false);
                n->size = s;
                node_add(parent, n);
            }
        }
        }
        if ((++files & 0x3FFF) == 0 && w.tick) w.tick(w.ctx, files, bytes, e->fts_path);
    }
    if (cancelled) {
        // Les dossiers encore ouverts ne sont rattachés à personne : on les libère un à un.
        FTSENT *p = e;
        while (p && p->fts_level >= 0) {
            RCNode *n = p->fts_pointer;
            if (n && (p->fts_info == FTS_D || p->fts_info == FTS_DP) && n != root) { rc_free(n); p->fts_pointer = NULL; }
            if (p->fts_level == 0) break;
            p = p->fts_parent;
        }
        rc_free(root);
        root = NULL;
    }
    fts_close(f);
    free(seen.slots);
    if (denied) *denied = refused;
    return root;
}

int64_t rc_remove(const char *path, int *failures) {
    int fails = 0;
    int64_t freed = 0;
    FTS *f = open_walk(path);
    if (!f) { if (failures) *failures = 1; return 0; }
    FTSENT *e;
    while ((e = fts_read(f))) {
        switch (e->fts_info) {
        case FTS_D: break;
        case FTS_DP:
            // ENOTEMPTY : un enfant a résisté, il est déjà compté.
            if (rmdir(e->fts_accpath) != 0 && errno != ENOTEMPTY && errno != EEXIST) fails++;
            break;
        case FTS_DNR: case FTS_ERR: case FTS_NS: case FTS_DC:
            if (e->fts_errno != ENOENT) fails++;
            break;
        default:
            if (unlink(e->fts_accpath) == 0) {
                if (e->fts_statp->st_nlink <= 1) freed += (int64_t)e->fts_statp->st_blocks * 512;
            } else if (errno != ENOENT) fails++;
        }
    }
    fts_close(f);
    if (failures) *failures = fails;
    return freed;
}
