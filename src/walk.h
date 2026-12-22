// Parcours du disque : mesure, arborescence, suppression. C pur, sans dépendance.
#ifndef RC_WALK_H
#define RC_WALK_H
#include <stdint.h>
#include <stdbool.h>

typedef struct RCNode {
    char *name;
    int64_t size;            // octets réellement occupés sur le disque
    bool isDir;
    struct RCNode **kids;
    int count, cap;
} RCNode;

typedef struct {
    volatile bool *cancel;                                   // peut être NULL
    void (*tick)(void *ctx, int64_t files, int64_t bytes, const char *path);
    void *ctx;
} RCWatch;

// Taille occupée par un fichier ou un dossier (liens physiques comptés une fois).
int64_t rc_size(const char *path, volatile bool *cancel);

// Arborescence ne gardant que ce qui pèse au moins `min` octets. NULL si annulé.
RCNode *rc_tree(const char *path, int64_t min, RCWatch watch, int64_t *denied);
void rc_free(RCNode *n);

// Supprime définitivement `path`, sans suivre les liens ni changer de volume.
// Continue si un élément résiste. Renvoie les octets supprimés.
int64_t rc_remove(const char *path, int *failures);
#endif
