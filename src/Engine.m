#import "Engine.h"
#include "walk.h"
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/time.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#ifdef __APPLE__
#include <sys/mount.h>
#include <sys/sysctl.h>
#else
#include <sys/statvfs.h>
#endif

static const int64_t MB = 1000 * 1000;

@interface RCEngine ()
@property (strong) NSString *home;
@property (strong) NSString *sys;          // préfixe des chemins système ("" sauf en test)
@property (strong) NSArray *cats;          // dernière analyse
@property (strong) NSArray *agents;        // dernière liste de démarrage
@end

@implementation RCEngine {
    volatile bool _cancel;
}

- (instancetype)init {
    if ((self = [super init])) {
        self.home = NSHomeDirectory();
        self.sys = @"";
#ifdef RC_TEST
        self.home = [NSString stringWithUTF8String:getenv("RC_HOME")];
        self.sys = [NSString stringWithUTF8String:getenv("RC_SYS")];
#endif
    }
    return self;
}

- (void)cancel { _cancel = true; }

#pragma mark - Outils

static BOOL isLink(NSString *p) {
    struct stat st;
    return lstat(p.fileSystemRepresentation, &st) == 0 && S_ISLNK(st.st_mode);
}
static BOOL isDir(NSString *p) {
    struct stat st;
    return lstat(p.fileSystemRepresentation, &st) == 0 && S_ISDIR(st.st_mode);
}
static BOOL exists(NSString *p) {
    struct stat st;
    return lstat(p.fileSystemRepresentation, &st) == 0;
}
static NSString *real(NSString *p) {
    char buf[PATH_MAX];
    if (!realpath(p.fileSystemRepresentation, buf)) return nil;
    return [NSString stringWithUTF8String:buf];
}
static NSArray *ls(NSString *dir) {
    if (isLink(dir)) return @[];
    NSArray *a = [[NSFileManager defaultManager] contentsOfDirectoryAtPath:dir error:NULL];
    return [(a ?: @[]) sortedArrayUsingSelector:@selector(compare:)];
}
static NSString *sh(NSString *s) { // cite un argument pour le shell
    return [NSString stringWithFormat:@"'%@'", [s stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"]];
}
static NSString *human(int64_t b) {
    double v = (double)b;
    if (v >= 1e12) return [[NSString stringWithFormat:@"%.2f To", v / 1e12] stringByReplacingOccurrencesOfString:@"." withString:@","];
    if (v >= 1e9) return [[NSString stringWithFormat:@"%.1f Go", v / 1e9] stringByReplacingOccurrencesOfString:@"." withString:@","];
    return [NSString stringWithFormat:@"%.0f Mo", v / 1e6];
}

- (NSString *)h:(NSString *)rel { return [self.home stringByAppendingPathComponent:rel]; }
- (NSString *)s:(NSString *)abs { return [self.sys stringByAppendingString:abs]; }

- (int)exec:(NSString *)tool args:(NSArray *)args out:(NSString **)out {
#ifdef RC_TEST
    tool = [[NSString stringWithUTF8String:getenv("RC_FAKEBIN")] stringByAppendingPathComponent:tool.lastPathComponent];
#endif
    if (![[NSFileManager defaultManager] isExecutableFileAtPath:tool]) { if (out) *out = @""; return 127; }
    NSTask *t = [NSTask new];
    NSPipe *p = [NSPipe pipe];
    t.launchPath = tool;
    t.arguments = args;
    t.standardOutput = p;
    t.standardError = p;
    t.standardInput = [NSFileHandle fileHandleWithNullDevice];
    @try { [t launch]; } @catch (NSException *e) { if (out) *out = e.reason; return 126; }
    NSData *d = [[p fileHandleForReading] readDataToEndOfFile];
    [t waitUntilExit];
    if (out) *out = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding] ?: @"";
    return t.terminationStatus;
}

// Passe par la fenêtre de mot de passe de macOS : l'app ne voit jamais le mot de passe.
- (NSString *)admin:(NSString *)command {
    NSString *out = nil;
    int rc = [self exec:@"/usr/bin/osascript" args:@[ @"-e", @"on run argv",
        @"-e", @"do shell script (item 1 of argv) with administrator privileges",
        @"-e", @"end run", command ] out:&out];
    if (rc == 0) return nil;
    if ([out rangeOfString:@"-128"].location != NSNotFound) return @"Annulé.";
    return out.length ? out : @"La commande a échoué.";
}

- (BOOL)fullDiskAccess {
    int fd = open([self h:@"Library/Application Support/com.apple.TCC/TCC.db"].fileSystemRepresentation, O_RDONLY);
    if (fd < 0) return NO;
    close(fd);
    return YES;
}

static int64_t freeBytes(NSString *path) {
#ifdef __APPLE__
    struct statfs s;
    return statfs(path.fileSystemRepresentation, &s) == 0 ? (int64_t)s.f_bavail * s.f_bsize : 0;
#else
    struct statvfs s;
    return statvfs(path.fileSystemRepresentation, &s) == 0 ? (int64_t)s.f_bavail * s.f_frsize : 0;
#endif
}

#pragma mark - État du Mac

- (NSDictionary *)info {
    NSMutableDictionary *r = [NSMutableDictionary dictionary];
    int64_t avail = freeBytes(self.home), total = 0, purge = 0;
#ifdef __APPLE__
    struct statfs s;
    if (statfs(self.home.fileSystemRepresentation, &s) == 0) total = (int64_t)s.f_blocks * s.f_bsize;
    NSURL *u = [NSURL fileURLWithPath:self.home];
    NSNumber *imp = nil;
    [u getResourceValue:&imp forKey:NSURLVolumeAvailableCapacityForImportantUsageKey error:NULL];
    if (imp && imp.longLongValue > avail) purge = imp.longLongValue - avail;

    char model[128] = ""; size_t n = sizeof model;
    sysctlbyname("hw.model", model, &n, NULL, 0);
    r[@"model"] = [NSString stringWithUTF8String:model] ?: @"";
    int64_t ram = 0; n = sizeof ram;
    sysctlbyname("hw.memsize", &ram, &n, NULL, 0);
    r[@"ram"] = @(ram);
    struct xsw_usage sw; n = sizeof sw;
    if (sysctlbyname("vm.swapusage", &sw, &n, NULL, 0) == 0) r[@"swap"] = @((int64_t)sw.xsu_used);
    struct timeval bt; n = sizeof bt;
    if (sysctlbyname("kern.boottime", &bt, &n, NULL, 0) == 0) r[@"uptime"] = @((int64_t)time(NULL) - (int64_t)bt.tv_sec);
#else
    struct statvfs s;
    if (statvfs(self.home.fileSystemRepresentation, &s) == 0) total = (int64_t)s.f_blocks * s.f_frsize;
#endif
    r[@"total"] = @(total);
    r[@"free"] = @(avail);
    r[@"purge"] = @(purge);
    r[@"fda"] = @([self fullDiskAccess]);
    r[@"os"] = [[NSProcessInfo processInfo] operatingSystemVersionString] ?: @"";
    r[@"snaps"] = @([self snapshotDates].count);
    return r;
}

#pragma mark - Analyse

- (NSMutableDictionary *)cat:(NSString *)cid risk:(NSString *)risk title:(NSString *)t desc:(NSString *)d mode:(NSString *)mode {
    return [@{ @"id": cid, @"risk": risk, @"title": t, @"desc": d, @"mode": mode, @"entries": [NSMutableArray array] } mutableCopy];
}

- (void)add:(NSMutableDictionary *)cat path:(NSString *)p name:(NSString *)name min:(int64_t)min {
    if (_cancel || !exists(p) || isLink(p)) return;
    int64_t size = rc_size(p.fileSystemRepresentation, &_cancel);
    if (size < min || size <= 0) return;
    [cat[@"entries"] addObject:@{ @"path": p, @"name": name ?: p.lastPathComponent, @"size": @(size) }];
}

- (void)addChildren:(NSMutableDictionary *)cat of:(NSString *)dir skip:(NSArray *)skip min:(int64_t)min {
    for (NSString *n in ls(dir)) {
        if ([skip containsObject:n] || [n isEqual:@".DS_Store"] || [n isEqual:@".localized"]) continue;
        [self add:cat path:[dir stringByAppendingPathComponent:n] name:n min:min];
    }
}

- (NSDictionary *)scan:(void (^)(NSDictionary *))progress {
    _cancel = false;
    BOOL fda = [self fullDiskAccess];
    NSMutableArray *cats = [NSMutableArray array];
    __block int step = 0;
    const int steps = 19;
    void (^tell)(NSString *) = ^(NSString *t) {
        step++;
        if (progress) progress(@{ @"step": t, @"i": @(step), @"n": @(steps) });
    };
    NSMutableDictionary *c;

    // ---- Sans risque : macOS et les apps recréent ces fichiers ----
    tell(@"Caches des apps");
    c = [self cat:@"caches" risk:@"sur" title:@"Caches des apps"
             desc:@"Fichiers temporaires que chaque app recrée au besoin. Le premier lancement qui suit peut être un peu plus lent." mode:@"empty"];
    [self addChildren:c of:[self h:@"Library/Caches"]
                 skip:@[ @"CloudKit", @"com.apple.bird", @"com.apple.HomeKit", @"com.apple.containermanagerd", @"FamilyCircle", @"Homebrew", @"pip", @"Yarn", @"CocoaPods" ] min:MB];
    [cats addObject:c];

    tell(@"Caches des apps isolées");
    c = [self cat:@"sandbox" risk:@"sur" title:@"Caches des apps du Mac App Store"
             desc:@"La même chose, mais rangée dans le dossier privé de chaque app." mode:@"empty"];
    if (fda) for (NSString *n in ls([self h:@"Library/Containers"]))
        [self add:c path:[self h:[NSString stringWithFormat:@"Library/Containers/%@/Data/Library/Caches", n]] name:n min:MB];
    [cats addObject:c];

    tell(@"Caches web des apps");
    c = [self cat:@"electron" risk:@"sur" title:@"Caches web (Discord, VS Code, Spotify…)"
             desc:@"Pages et images gardées par les apps bâties comme un navigateur. Tes comptes et réglages ne bougent pas." mode:@"empty"];
    for (NSString *app in ls([self h:@"Library/Application Support"])) {
        if ([app hasPrefix:@"com.apple."]) continue;
        for (NSString *k in @[ @"Cache", @"Code Cache", @"GPUCache", @"CachedData", @"CachedExtensionVSIXs", @"DawnCache", @"DawnGraphiteCache", @"DawnWebGPUCache" ]) {
            NSString *p = [self h:[NSString stringWithFormat:@"Library/Application Support/%@/%@", app, k]];
            if (isDir(p)) [self add:c path:p name:[NSString stringWithFormat:@"%@ › %@", app, k] min:MB];
        }
    }
    [cats addObject:c];

    tell(@"Journaux");
    c = [self cat:@"logs" risk:@"sur" title:@"Journaux et rapports de plantage"
             desc:@"Des historiques techniques, utiles seulement pour enquêter sur un bug." mode:@"empty"];
    [self addChildren:c of:[self h:@"Library/Logs"] skip:@[] min:1];
    [cats addObject:c];

    tell(@"Outils de développement");
    c = [self cat:@"dev" risk:@"sur" title:@"Caches de développement"
             desc:@"Compilations Xcode et paquets déjà téléchargés (Homebrew, npm, pip, Gradle…). Ils reviennent à la prochaine compilation." mode:@"empty"];
    NSArray *dev = @[
        @[ @"Library/Developer/Xcode/DerivedData", @"Xcode : DerivedData" ],
        @[ @"Library/Developer/CoreSimulator/Caches", @"Simulateurs : caches" ],
        @[ @"Library/Caches/Homebrew", @"Homebrew" ], @[ @"Library/Caches/pip", @"pip" ],
        @[ @"Library/Caches/Yarn", @"Yarn" ], @[ @"Library/Caches/CocoaPods", @"CocoaPods" ],
        @[ @".npm/_cacache", @"npm" ], @[ @".gradle/caches", @"Gradle" ], @[ @".cache/pip", @"pip (.cache)" ],
        @[ @".cache/uv", @"uv" ], @[ @".cache/yarn", @"Yarn (.cache)" ], @[ @".android/cache", @"Android" ] ];
    for (NSArray *d in dev) [self add:c path:[self h:d[0]] name:d[1] min:MB];
    [cats addObject:c];

    tell(@"Caches système");
    c = [self cat:@"sysadmin" risk:@"sur" title:@"Caches et journaux communs"
             desc:@"Partagés par tous les comptes du Mac. macOS te demandera ton mot de passe." mode:@"admin"];
    for (NSString *d in @[ @"/Library/Caches", @"/Library/Logs" ])
        for (NSString *n in ls([self s:d])) {
            if ([n hasPrefix:@"com.apple."] || [n isEqual:@".DS_Store"]) continue;
            [self add:c path:[[self s:d] stringByAppendingPathComponent:n] name:n min:MB];
        }
    [cats addObject:c];

    // ---- À vérifier : peut contenir quelque chose que tu veux garder ----
    tell(@"Corbeille");
    c = [self cat:@"trash" risk:@"verif" title:@"Corbeille"
             desc:@"Suppression définitive : jette un œil avant de vider." mode:@"delete"];
    [self addChildren:c of:[self h:@".Trash"] skip:@[] min:1];
    [cats addObject:c];

    tell(@"Sauvegardes d’iPhone");
    c = [self cat:@"backups" risk:@"verif" title:@"Sauvegardes d’iPhone et d’iPad"
             desc:@"Souvent énormes, et comptées dans « Données système ». Garde la plus récente si tu n’as pas de sauvegarde iCloud." mode:@"trash"];
    NSString *bk = [self h:@"Library/Application Support/MobileSync/Backup"];
    for (NSString *n in ls(bk)) {
        NSString *p = [bk stringByAppendingPathComponent:n];
        if (!isDir(p)) continue;
        NSDictionary *i = [NSDictionary dictionaryWithContentsOfFile:[p stringByAppendingPathComponent:@"Info.plist"]];
        NSString *name = [i[@"Device Name"] isKindOfClass:[NSString class]] ? i[@"Device Name"] : n;
        if ([i[@"Last Backup Date"] isKindOfClass:[NSDate class]]) {
            NSDateFormatter *f = [NSDateFormatter new];
            f.dateFormat = @"dd.MM.yyyy";
            name = [NSString stringWithFormat:@"%@, %@", name, [f stringFromDate:i[@"Last Backup Date"]]];
        }
        [self add:c path:p name:name min:1];
    }
    [cats addObject:c];

    tell(@"Modèles Ollama");
    c = [self cat:@"ollama" risk:@"verif" title:@"Modèles Ollama"
             desc:@"Chaque modèle se retélécharge si besoin. La suppression passe par Ollama, qui doit être ouvert." mode:@"ollama"];
    [self addOllama:c];
    [cats addObject:c];

    tell(@"Modèles LM Studio");
    c = [self cat:@"lmstudio" risk:@"verif" title:@"Modèles LM Studio"
             desc:@"Retéléchargeables depuis LM Studio." mode:@"trash"];
    for (NSString *root in @[ @".lmstudio/models", @".cache/lm-studio/models" ])
        for (NSString *pub in ls([self h:root])) {
            NSString *pd = [[self h:root] stringByAppendingPathComponent:pub];
            if (isDir(pd)) for (NSString *m in ls(pd))
                [self add:c path:[pd stringByAppendingPathComponent:m] name:[NSString stringWithFormat:@"%@/%@", pub, m] min:MB];
        }
    [cats addObject:c];

    tell(@"Autres modèles et caches");
    c = [self cat:@"dotcache" risk:@"verif" title:@"Dossier caché .cache"
             desc:@"Modèles d’IA (Hugging Face, Whisper, Torch…) et caches d’outils en ligne de commande. Ils se retéléchargent." mode:@"trash"];
    [self addChildren:c of:[self h:@".cache"] skip:@[ @"pip", @"uv", @"yarn", @"lm-studio" ] min:20 * MB];
    [cats addObject:c];

    tell(@"Installateurs");
    c = [self cat:@"installers" risk:@"verif" title:@"Installateurs et images disque"
             desc:@"Les .dmg, .pkg, .iso et .ipsw dans Téléchargements ou sur le Bureau, et les installateurs de macOS. Inutiles une fois l’app installée." mode:@"trash"];
    NSSet *ext = [NSSet setWithArray:@[ @"dmg", @"pkg", @"iso", @"ipsw", @"xip", @"mpkg" ]];
    for (NSString *d in @[ @"Downloads", @"Desktop" ])
        for (NSString *n in ls([self h:d]))
            if ([ext containsObject:n.pathExtension.lowercaseString])
                [self add:c path:[[self h:d] stringByAppendingPathComponent:n] name:n min:MB];
    [self addChildren:c of:[self h:@"Library/iTunes/iPhone Software Updates"] skip:@[] min:MB];
    for (NSString *n in ls([self s:@"/Applications"]))
        if (([n hasPrefix:@"Install macOS"] || [n hasPrefix:@"Installer macOS"]) && [n hasSuffix:@".app"])
            [self add:c path:[[self s:@"/Applications"] stringByAppendingPathComponent:n] name:n min:MB];
    [cats addObject:c];

    tell(@"Xcode");
    c = [self cat:@"xcode" risk:@"verif" title:@"Xcode : archives et symboles d’iPhone"
             desc:@"Les symboles reviennent quand tu rebranches l’iPhone. Les archives, elles, contiennent tes anciennes versions d’apps." mode:@"trash"];
    for (NSArray *d in @[ @[ @"Library/Developer/Xcode/iOS DeviceSupport", @"Symboles" ], @[ @"Library/Developer/Xcode/Archives", @"Archives" ] ])
        for (NSString *n in ls([self h:d[0]]))
            [self add:c path:[[self h:d[0]] stringByAppendingPathComponent:n] name:[NSString stringWithFormat:@"%@ %@", d[1], n] min:MB];
    [cats addObject:c];

    tell(@"Restes d’apps désinstallées");
    c = [self cat:@"orphans" risk:@"verif" title:@"Restes d’apps désinstallées"
             desc:@"Dossiers dont l’app semble absente de ce Mac. C’est une déduction : vérifie chaque nom." mode:@"trash"];
    [self addOrphans:c containers:fda];
    [cats addObject:c];

    // ---- À gérer dans leur app ----
    tell(@"Machines virtuelles");
    c = [self cat:@"vm" risk:@"info" title:@"Machines virtuelles"
             desc:@"Parallels, UTM, VMware, Docker. Chaque disque virtuel grossit sans jamais rétrécir seul. Dans Parallels : supprime les instantanés, puis Fichier › Libérer de l’espace disque." mode:@"reveal"];
    for (NSString *d in @[ @"Parallels", @"Virtual Machines.localized", @"Library/Containers/com.utmapp.UTM/Data/Documents" ])
        for (NSString *n in ls([self h:d]))
            [self add:c path:[[self h:d] stringByAppendingPathComponent:n] name:n min:50 * MB];
    for (NSString *n in ls([self s:@"/Users/Shared/Parallels"]))
        [self add:c path:[[self s:@"/Users/Shared/Parallels"] stringByAppendingPathComponent:n] name:n min:50 * MB];
    [self add:c path:[self h:@"Library/Containers/com.docker.docker/Data/vms"] name:@"Docker" min:50 * MB];
    [cats addObject:c];

    tell(@"Simulateurs");
    c = [self cat:@"sims" risk:@"info" title:@"Simulateurs iPhone"
             desc:@"À gérer dans Xcode › Window › Devices and Simulators, et Xcode › Settings pour les versions d’iOS." mode:@"reveal"];
    [self add:c path:[self h:@"Library/Developer/CoreSimulator/Devices"] name:@"Appareils simulés" min:50 * MB];
    [self add:c path:[self s:@"/Library/Developer/CoreSimulator"] name:@"Versions d’iOS" min:50 * MB];
    [cats addObject:c];

    tell(@"Messages et Mail");
    c = [self cat:@"msg" risk:@"info" title:@"Pièces jointes de Messages et Mail"
             desc:@"Pour Messages : Réglages › Général › Stockage › Messages, tu y tries par taille. Ne supprime pas ces dossiers à la main." mode:@"reveal"];
    if (fda) {
        [self add:c path:[self h:@"Library/Messages/Attachments"] name:@"Messages" min:50 * MB];
        [self add:c path:[self h:@"Library/Mail"] name:@"Mail" min:50 * MB];
    }
    [cats addObject:c];

    tell(@"Mémoire virtuelle");
    c = [self cat:@"swap" risk:@"info" title:@"Mémoire virtuelle"
             desc:@"Quand la RAM est pleine, macOS déborde sur le disque. Un redémarrage remet ça presque à zéro." mode:@"reveal"];
    [self add:c path:[self s:@"/private/var/vm"] name:@"Fichiers d’échange" min:50 * MB];
    [cats addObject:c];

    if (_cancel) return @{ @"cancelled": @YES };
    for (NSMutableDictionary *k in cats)
        [k[@"entries"] sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) { return [b[@"size"] compare:a[@"size"]]; }];
    @synchronized (self) { self.cats = cats; }
    return @{ @"cats": cats, @"fda": @(fda) };
}

- (void)addOllama:(NSMutableDictionary *)cat {
    NSString *root = [self h:@".ollama/models/manifests"];
    NSDirectoryEnumerator *en = [[NSFileManager defaultManager] enumeratorAtPath:root];
    for (NSString *rel in en) {
        NSArray *k = rel.pathComponents;
        if (k.count != 4 || [k.lastObject hasPrefix:@"."]) continue;
        NSString *p = [root stringByAppendingPathComponent:rel];
        NSData *d = [NSData dataWithContentsOfFile:p];
        NSDictionary *m = d ? [NSJSONSerialization JSONObjectWithData:d options:0 error:NULL] : nil;
        if (![m isKindOfClass:[NSDictionary class]] || ![m[@"layers"] isKindOfClass:[NSArray class]]) continue;
        int64_t size = 0;
        for (NSDictionary *l in m[@"layers"]) size += [l[@"size"] longLongValue];
        NSString *name = [NSString stringWithFormat:@"%@:%@", k[2], k[3]];
        if (![k[1] isEqual:@"library"]) name = [NSString stringWithFormat:@"%@/%@", k[1], name];
        if (![k[0] isEqual:@"registry.ollama.ai"]) name = [NSString stringWithFormat:@"%@/%@", k[0], name];
        [cat[@"entries"] addObject:@{ @"path": p, @"name": name, @"size": @(size) }];
    }
}

- (void)addOrphans:(NSMutableDictionary *)cat containers:(BOOL)withContainers {
    // Deux premiers segments (« com.discord ») de chaque app présente : tout l'éditeur est épargné.
    NSMutableSet *vendors = [NSMutableSet setWithObject:@"com.apple"];
    NSMutableArray *dirs = [@[ [self s:@"/Applications"], [self h:@"Applications"], [self h:@"Applications (Parallels)"] ] mutableCopy];
    for (NSString *d in [dirs copy])
        for (NSString *n in ls(d))
            if (![n hasSuffix:@".app"] && isDir([d stringByAppendingPathComponent:n])) [dirs addObject:[d stringByAppendingPathComponent:n]];
    for (NSString *d in dirs)
        for (NSString *n in ls(d)) {
            if (![n hasSuffix:@".app"]) continue;
            NSDictionary *i = [NSDictionary dictionaryWithContentsOfFile:[d stringByAppendingPathComponent:[n stringByAppendingString:@"/Contents/Info.plist"]]];
            NSString *v = [self vendor:i[@"CFBundleIdentifier"]];
            if (v) [vendors addObject:v];
        }
    // Un agent de démarrage encore présent prouve aussi que l'éditeur est installé.
    for (NSString *d in @[ [self h:@"Library/LaunchAgents"], [self s:@"/Library/LaunchAgents"], [self s:@"/Library/LaunchDaemons"] ])
        for (NSString *n in ls(d)) {
            NSString *v = [self vendor:n.stringByDeletingPathExtension];
            if (v) [vendors addObject:v];
        }
    NSMutableArray *where = [@[ @"Library/Application Support", @"Library/WebKit", @"Library/HTTPStorages" ] mutableCopy];
    if (withContainers) [where addObject:@"Library/Containers"];
    for (NSString *w in where)
        for (NSString *n in ls([self h:w])) {
            NSString *v = [self vendor:n];
            NSString *p = [[self h:w] stringByAppendingPathComponent:n];
            if (!v || [vendors containsObject:v] || !isDir(p)) continue;
            if (self.appInstalled && self.appInstalled(n)) continue;
            [self add:cat path:p name:[NSString stringWithFormat:@"%@ (%@)", n, w.lastPathComponent] min:5 * MB];
        }
}

- (NSString *)vendor:(id)bundleID {
    if (![bundleID isKindOfClass:[NSString class]]) return nil;
    NSArray *k = [[bundleID lowercaseString] componentsSeparatedByString:@"."];
    if (k.count < 3 || [k[0] length] < 2 || [k[1] length] < 1 || [bundleID rangeOfString:@" "].location != NSNotFound) return nil;
    return [NSString stringWithFormat:@"%@.%@", k[0], k[1]];
}

#pragma mark - Nettoyage

// Dernier garde-fou : quoi qu'il arrive plus haut, rien n'est touché hors de ces zones.
- (BOOL)mayRemove:(NSString *)p mode:(NSString *)mode {
    if (!p.isAbsolutePath || [p.pathComponents containsObject:@".."] || isLink(p) || !exists(p)) return NO;
    NSString *parent = real(p.stringByDeletingLastPathComponent);
    NSString *home = real(self.home);
    if (!parent || !home || home.length < 2) return NO;
    NSString *full = [parent stringByAppendingPathComponent:p.lastPathComponent];
    if ([mode isEqual:@"admin"]) {
        for (NSString *z in @[ @"/Library/Caches", @"/Library/Logs" ])
            if ([parent isEqual:real([self s:z])]) return YES;
        return NO;
    }
    if ([mode isEqual:@"trash"] && [parent isEqual:real([self s:@"/Applications"])] && [full hasSuffix:@".app"]) return YES;
    if (![full hasPrefix:[home stringByAppendingString:@"/"]]) return NO;
    NSArray *rel = [[full substringFromIndex:home.length + 1] pathComponents];
    return rel.count >= 2 && !([rel[0] isEqual:@"Library"] && rel.count < 3);
}

- (NSString *)runningOwner:(NSString *)name in:(NSSet *)running {
    NSString *n = [[name componentsSeparatedByString:@" › "][0] lowercaseString];
    if ([running containsObject:n]) return n;
    NSDictionary *alias = @{ @"google": @"com.google.chrome", @"code": @"com.microsoft.vscode", @"firefox": @"org.mozilla.firefox",
                             @"bravesoftware": @"com.brave.browser", @"microsoft edge": @"com.microsoft.edgemac" };
    NSString *a = alias[n];
    return a && [running containsObject:a] ? n : nil;
}

- (NSDictionary *)clean:(NSArray *)ids progress:(void (^)(NSDictionary *))progress {
    // L'interface n'envoie que des numéros « catégorie/élément » de la dernière analyse, jamais de chemins.
    NSArray *cats;
    @synchronized (self) { cats = self.cats; }
    NSMutableArray *jobs = [NSMutableArray array];
    int64_t gone = 0, trash = 0;
    int nGone = 0, nTrash = 0;
    for (id s in ids) {
        NSArray *k = [s isKindOfClass:[NSString class]] ? [s componentsSeparatedByString:@"/"] : nil;
        if (k.count != 2) continue;
        NSUInteger ci = (NSUInteger)[k[0] integerValue], ei = (NSUInteger)[k[1] integerValue];
        if (ci >= cats.count || ei >= [cats[ci][@"entries"] count]) continue;
        NSDictionary *cat = cats[ci], *e = cat[@"entries"][ei];
        if ([cat[@"mode"] isEqual:@"reveal"]) continue;
        [jobs addObject:@[ cat, e ]];
        if ([cat[@"mode"] isEqual:@"trash"]) { trash += [e[@"size"] longLongValue]; nTrash++; }
        else { gone += [e[@"size"] longLongValue]; nGone++; }
    }
    if (!jobs.count) return @{ @"error": @"Rien de sélectionné." };

    NSMutableString *text = [NSMutableString string];
    if (nGone) [text appendFormat:@"%@ supprimés définitivement (éléments : %d).\n", human(gone), nGone];
    if (nTrash) [text appendFormat:@"%@ mis à la corbeille (éléments : %d), récupérables tant que tu ne la vides pas.\n", human(trash), nTrash];
    [text appendString:@"\nLes apps ouvertes gardent leur cache : ferme-les avant pour tout récupérer."];
    if (!self.confirm || !self.confirm(@"Lancer le nettoyage ?", text, @"Nettoyer")) return @{ @"cancelled": @YES };

    _cancel = false;
    int64_t before = freeBytes(self.home), freed = 0, trashed = 0;
    NSMutableArray *failed = [NSMutableArray array], *skipped = [NSMutableArray array], *adminJobs = [NSMutableArray array];
    NSSet *running = self.runningApps ? self.runningApps() : [NSSet set];
    int i = 0;
    for (NSArray *job in jobs) {
        if (_cancel) break;
        NSString *mode = job[0][@"mode"], *p = job[1][@"path"], *name = job[1][@"name"];
        int64_t size = [job[1][@"size"] longLongValue];
        if (progress) progress(@{ @"step": name, @"i": @(++i), @"n": @(jobs.count) });
        if (!exists(p)) continue;

        if ([mode isEqual:@"ollama"]) {
            NSString *out = nil, *bin = nil;
            for (NSString *b in @[ @"/usr/local/bin/ollama", @"/opt/homebrew/bin/ollama", @"/Applications/Ollama.app/Contents/Resources/ollama" ])
                if ([[NSFileManager defaultManager] isExecutableFileAtPath:b]) { bin = b; break; }
#ifdef RC_TEST
            bin = @"ollama";
#endif
            int rc = bin ? [self exec:bin args:@[ @"rm", name ] out:&out] : 127;
            if (rc == 0) freed += size;
            else [failed addObject:@{ @"name": name, @"why": bin ? @"Ouvre Ollama, puis réessaie." : @"Programme Ollama introuvable." }];
            continue;
        }
        if (![self mayRemove:p mode:mode]) { [failed addObject:@{ @"name": name, @"why": @"Emplacement protégé." }]; continue; }
        if ([mode isEqual:@"admin"]) { [adminJobs addObject:job[1]]; continue; }
        if ([mode isEqual:@"trash"]) {
            NSString *err = self.moveToTrash ? self.moveToTrash(p) : @"Corbeille indisponible.";
            if (err) [failed addObject:@{ @"name": name, @"why": err }]; else trashed += size;
            continue;
        }
        int fails = 0;
        if ([mode isEqual:@"empty"]) {
            if ([self runningOwner:name in:running]) { [skipped addObject:name]; continue; }
            if (isDir(p)) { // on vide le dossier sans l'enlever
                for (NSString *n in [[NSFileManager defaultManager] contentsOfDirectoryAtPath:p error:NULL] ?: @[]) {
                    int f = 0;
                    freed += rc_remove([p stringByAppendingPathComponent:n].fileSystemRepresentation, &f);
                    fails += f;
                }
            } else freed += rc_remove(p.fileSystemRepresentation, &fails);
        } else if ([mode isEqual:@"delete"]) {
            freed += rc_remove(p.fileSystemRepresentation, &fails);
        }
        if (fails) [failed addObject:@{ @"name": name, @"why": [NSString stringWithFormat:@"%d fichier%@ protégé%@ par macOS.", fails, fails > 1 ? @"s" : @"", fails > 1 ? @"s" : @""] }];
    }
    if (adminJobs.count) {
        NSMutableString *cmd = [NSMutableString stringWithString:@"/bin/rm -rf --"];
        for (NSDictionary *e in adminJobs) [cmd appendFormat:@" %@", sh(e[@"path"])];
        [cmd appendString:@" 2>/dev/null; true"];
        NSString *err = [self admin:cmd];
        for (NSDictionary *e in adminJobs) {
            int64_t left = exists(e[@"path"]) ? rc_size([e[@"path"] fileSystemRepresentation], NULL) : 0;
            freed += MAX((int64_t)0, [e[@"size"] longLongValue] - left);
            if (left > 0) [failed addObject:@{ @"name": e[@"name"], @"why": err ?: @"Protégé par macOS." }];
        }
    }
    return @{ @"freed": @(freed), @"trashed": @(trashed), @"failed": failed, @"skipped": skipped,
              @"real": @(freeBytes(self.home) - before) };
}

#pragma mark - Instantanés Time Machine

- (NSArray *)snapshotDates {
    NSString *out = nil;
    [self exec:@"/usr/bin/tmutil" args:@[ @"listlocalsnapshots", @"/" ] out:&out];
    NSMutableArray *dates = [NSMutableArray array];
    NSCharacterSet *bad = [[NSCharacterSet characterSetWithCharactersInString:@"0123456789-"] invertedSet];
    for (NSString *l in [out componentsSeparatedByString:@"\n"]) {
        if (![l hasPrefix:@"com.apple.TimeMachine."]) continue; // les instantanés de mise à jour de macOS restent
        NSString *d = [l substringFromIndex:22];
        if ([d hasSuffix:@".local"]) d = [d substringToIndex:d.length - 6];
        if (d.length && [d rangeOfCharacterFromSet:bad].location == NSNotFound) [dates addObject:d];
    }
    return dates;
}

- (NSDictionary *)deleteSnapshots {
    NSArray *dates = [self snapshotDates];
    if (!dates.count) return @{ @"error": @"Aucun instantané Time Machine sur ce Mac." };
    if (!self.confirm || !self.confirm(@"Supprimer les instantanés locaux ?",
        [NSString stringWithFormat:@"Instantanés Time Machine stockés sur ce disque : %d. Tu ne pourras plus revenir à ces versions. Tes sauvegardes sur disque externe ne sont pas touchées.", (int)dates.count], @"Supprimer"))
        return @{ @"cancelled": @YES };
    int64_t before = freeBytes(self.home);
    NSMutableString *cmd = [NSMutableString string];
    for (NSString *d in dates) [cmd appendFormat:@"/usr/bin/tmutil deletelocalsnapshots %@; ", d];
    [cmd appendString:@"true"];
    NSString *err = [self admin:cmd];
    if (err) return @{ @"error": err };
    return @{ @"left": @([self snapshotDates].count), @"real": @(freeBytes(self.home) - before) };
}

#pragma mark - Radiographie

- (BOOL)trashable:(NSString *)p {
    NSString *apps = [self s:@"/Applications"];
    if ([p.stringByDeletingLastPathComponent isEqual:apps]) return [p hasSuffix:@".app"] && ![p hasSuffix:@"/Safari.app"];
    if (![p hasPrefix:[self.home stringByAppendingString:@"/"]]) return NO;
    if ([p.pathExtension.lowercaseString isEqual:@"photoslibrary"]) return NO;
    NSArray *k = [[p substringFromIndex:self.home.length + 1] pathComponents];
    NSArray *keep = @[ @"Desktop", @"Documents", @"Downloads", @"Library", @"Movies", @"Music", @"Pictures", @"Public", @"Applications",
                       @".Trash", @".ssh", @".gnupg", @".config" ];
    if (k.count == 1) return ![keep containsObject:k[0]];
    if ([@[ @".ssh", @".gnupg", @".Trash", @".ollama" ] containsObject:k[0]]) return NO;
    if ([k[0] isEqual:@"Library"]) {
        if (k.count < 3) return NO;
        NSArray *never = @[ @"Keychains", @"Preferences", @"Mobile Documents", @"Mail", @"Messages", @"CloudStorage", @"Accounts",
                            @"Group Containers", @"Photos", @"Calendars", @"Safari", @"Biome", @"Metadata" ];
        if ([never containsObject:k[1]] || [k[2] hasPrefix:@"com.apple."]) return NO;
        // Un seul bloc par app : pas de découpe au milieu de ses données.
        if ([@[ @"Containers", @"Application Support" ] containsObject:k[1]] && k.count > 3 && ![k[2] isEqual:@"MobileSync"]) return NO;
        if ([k[2] isEqual:@"MobileSync"]) return k.count == 5;
    }
    return YES;
}

- (NSDictionary *)json:(RCNode *)n path:(NSString *)path {
    NSMutableArray *kids = [NSMutableArray arrayWithCapacity:(NSUInteger)n->count];
    for (int i = 0; i < n->count; i++) {
        NSString *name = [NSString stringWithUTF8String:n->kids[i]->name];
        if (name) [kids addObject:[self json:n->kids[i] path:[path stringByAppendingPathComponent:name]]];
    }
    [kids sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) { return [b[@"s"] compare:a[@"s"]]; }];
    return @{ @"n": path.lastPathComponent, @"p": path, @"s": @(n->size), @"d": @(n->isDir), @"t": @([self trashable:path]), @"c": kids };
}

typedef struct { void (^__unsafe_unretained block)(NSDictionary *); } TickCtx;
static void onTick(void *ctx, int64_t files, int64_t bytes, const char *path) {
    @autoreleasepool {
        TickCtx *t = ctx;
        NSString *p = [NSString stringWithUTF8String:path] ?: @"";
        if ([p hasPrefix:@"/System/Volumes/Data"]) p = [p substringFromIndex:20];
        if (t->block) t->block(@{ @"files": @(files), @"bytes": @(bytes), @"step": p });
    }
}

- (NSDictionary *)tree:(void (^)(NSDictionary *))progress {
    _cancel = false;
    NSString *root = @"/System/Volumes/Data";
#ifdef RC_TEST
    root = self.sys;
#endif
    TickCtx t = { progress };
    RCWatch w = { &_cancel, onTick, &t };
    int64_t denied = 0;
    RCNode *n = rc_tree(root.fileSystemRepresentation, 50 * MB, w, &denied);
    if (!n) return @{ @"cancelled": @YES };
#ifdef RC_TEST
    NSDictionary *j = [self json:n path:root];
#else
    NSDictionary *j = [self json:n path:@"/"]; // l'utilisateur voit /Users, pas /System/Volumes/Data/Users
#endif
    rc_free(n);
    return @{ @"root": j, @"denied": @(denied) };
}

- (NSDictionary *)trashOne:(NSString *)p {
    BOOL ok = [p isKindOfClass:[NSString class]] && p.isAbsolutePath && ![p.pathComponents containsObject:@".."] && exists(p) && !isLink(p) && [self trashable:p];
    if (ok) { // un dossier parent qui serait un lien mènerait ailleurs que prévu
        NSString *parent = p.stringByDeletingLastPathComponent;
        NSString *base = [p hasPrefix:[self.home stringByAppendingString:@"/"]] ? self.home : [self s:@"/Applications"];
        NSString *expected = [real(base) stringByAppendingString:[parent substringFromIndex:base.length]];
        ok = [real(parent) isEqual:expected];
    }
    if (!ok) return @{ @"error": @"Cet élément est protégé : gère-le depuis le Finder ou son app." };
    int64_t size = rc_size(p.fileSystemRepresentation, NULL);
    if (!self.confirm || !self.confirm(@"Mettre à la corbeille ?", [NSString stringWithFormat:@"%@\n%@", p, human(size)], @"Mettre à la corbeille"))
        return @{ @"cancelled": @YES };
    NSString *err = self.moveToTrash ? self.moveToTrash(p) : @"Corbeille indisponible.";
    return err ? @{ @"error": err } : @{ @"trashed": @(size) };
}

#pragma mark - Démarrage

- (NSString *)domain { return [NSString stringWithFormat:@"gui/%d", (int)getuid()]; }

- (NSSet *)disabledIn:(NSString *)domain {
    NSString *out = nil;
    [self exec:@"/bin/launchctl" args:@[ @"print-disabled", domain ] out:&out];
    NSMutableSet *set = [NSMutableSet set];
    for (NSString *l in [out componentsSeparatedByString:@"\n"]) {
        NSArray *k = [l componentsSeparatedByString:@"\""];
        if (k.count == 3 && ([k[2] rangeOfString:@"disabled"].location != NSNotFound || [k[2] rangeOfString:@"true"].location != NSNotFound)) [set addObject:k[1]];
    }
    return set;
}

- (NSDictionary *)startup {
    NSMutableArray *list = [NSMutableArray array];
    NSSet *offUser = [self disabledIn:[self domain]], *offSys = [self disabledIn:@"system"];
    NSArray *places = @[ @[ [self h:@"Library/LaunchAgents"], @"user" ], @[ [self s:@"/Library/LaunchAgents"], @"user" ], @[ [self s:@"/Library/LaunchDaemons"], @"system" ] ];
    for (NSArray *pl in places)
        for (NSString *f in ls(pl[0])) {
            if (![f hasSuffix:@".plist"] || [f hasPrefix:@"com.apple."]) continue;
            NSString *path = [pl[0] stringByAppendingPathComponent:f];
            NSDictionary *d = [NSDictionary dictionaryWithContentsOfFile:path];
            NSString *label = d[@"Label"];
            if (![label isKindOfClass:[NSString class]] || !label.length) continue;
            NSString *prog = d[@"Program"];
            if (![prog isKindOfClass:[NSString class]]) {
                NSArray *a = d[@"ProgramArguments"];
                prog = [a isKindOfClass:[NSArray class]] && a.count && [a[0] isKindOfClass:[NSString class]] ? a[0] : @"";
            }
            BOOL sysd = [pl[1] isEqual:@"system"];
            BOOL off = [(sysd ? offSys : offUser) containsObject:label];
            BOOL always = [d[@"RunAtLoad"] isKindOfClass:[NSNumber class]] && [d[@"RunAtLoad"] boolValue];
            if (d[@"KeepAlive"] && !([d[@"KeepAlive"] isKindOfClass:[NSNumber class]] && ![d[@"KeepAlive"] boolValue])) always = YES;
            [list addObject:@{ @"label": label, @"path": path, @"prog": prog, @"scope": pl[1], @"on": @(!off), @"always": @(always),
                               @"missing": @(prog.isAbsolutePath && !exists(prog)) }];
        }
    @synchronized (self) { self.agents = list; }
    return @{ @"list": list };
}

- (NSDictionary *)setStartup:(NSString *)path on:(BOOL)on {
    NSArray *agents;
    @synchronized (self) { agents = self.agents; }
    NSDictionary *a = nil;
    for (NSDictionary *k in agents) if ([k[@"path"] isEqual:path]) a = k;
    if (!a) return @{ @"error": @"Élément introuvable, actualise la liste." };
    BOOL sysd = [a[@"scope"] isEqual:@"system"];
    NSString *dom = sysd ? @"system" : [self domain];
    NSString *target = [NSString stringWithFormat:@"%@/%@", dom, a[@"label"]];
    if (sysd) {
        NSString *cmd = on
            ? [NSString stringWithFormat:@"/bin/launchctl enable %@; /bin/launchctl bootstrap system %@ 2>/dev/null; true", sh(target), sh(path)]
            : [NSString stringWithFormat:@"/bin/launchctl disable %@; /bin/launchctl bootout %@ 2>/dev/null; true", sh(target), sh(target)];
        NSString *err = [self admin:cmd];
        if (err) return @{ @"error": err };
    } else {
        [self exec:@"/bin/launchctl" args:@[ on ? @"enable" : @"disable", target ] out:NULL];
        [self exec:@"/bin/launchctl" args:on ? @[ @"bootstrap", dom, path ] : @[ @"bootout", target ] out:NULL];
    }
    BOOL now = ![[self disabledIn:dom] containsObject:a[@"label"]];
    if (now != on) return @{ @"error": @"macOS a refusé le changement." };
    return [self startup];
}

#pragma mark - Processus et entretien

- (NSDictionary *)procs {
    NSString *out = nil;
    [self exec:@"/bin/ps" args:@[ @"-Aceo", @"pid=,pcpu=,rss=,comm=" ] out:&out];
    NSMutableArray *list = [NSMutableArray array];
    for (NSString *l in [out componentsSeparatedByString:@"\n"]) {
        NSScanner *s = [NSScanner scannerWithString:l];
        s.locale = nil;
        int pid = 0; double cpu = 0; long long rss = 0;
        // ps écrit « 3,5 » quand le système est en français
        NSString *cpuText = nil;
        if (![s scanInt:&pid] || ![s scanUpToCharactersFromSet:[NSCharacterSet whitespaceCharacterSet] intoString:&cpuText] || ![s scanLongLong:&rss]) continue;
        cpu = [[cpuText stringByReplacingOccurrencesOfString:@"," withString:@"."] doubleValue];
        NSString *name = [[l substringFromIndex:s.scanLocation] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        [list addObject:@{ @"pid": @(pid), @"cpu": @(cpu), @"mem": @(rss * 1024), @"name": name }];
    }
    NSMutableDictionary *keep = [NSMutableDictionary dictionary];
    for (NSString *key in @[ @"cpu", @"mem" ]) {
        NSArray *top = [list sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) { return [b[key] compare:a[key]]; }];
        for (NSDictionary *d in [top subarrayWithRange:NSMakeRange(0, MIN((NSUInteger)8, top.count))]) keep[d[@"pid"]] = d;
    }
    NSMutableArray *r = [NSMutableArray array];
    for (NSDictionary *d in keep.allValues) {
        NSMutableDictionary *m = [d mutableCopy];
        m[@"quit"] = self.canQuitPid ? self.canQuitPid([d[@"pid"] intValue]) : @NO;
        [r addObject:m];
    }
    return @{ @"list": r };
}

- (NSDictionary *)maintain:(NSString *)what {
    NSString *err = nil;
    if ([what isEqual:@"dns"]) err = [self admin:@"/usr/bin/dscacheutil -flushcache; /usr/bin/killall -HUP mDNSResponder; true"];
    else if ([what isEqual:@"spotlight"]) {
        if (!self.confirm || !self.confirm(@"Reconstruire l’index Spotlight ?", @"La recherche sera incomplète et le Mac plus lent pendant une à plusieurs heures. À faire seulement si Spotlight bugue.", @"Reconstruire")) return @{ @"cancelled": @YES };
        err = [self admin:@"/usr/bin/mdutil -E /"];
    } else if ([what isEqual:@"openwith"]) {
        NSString *out = nil;
        if ([self exec:@"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
                  args:@[ @"-r", @"-domain", @"local", @"-domain", @"system", @"-domain", @"user" ] out:&out] != 0) err = @"macOS a refusé.";
    } else if ([what isEqual:@"finder"]) {
        if ([self exec:@"/usr/bin/killall" args:@[ @"Finder", @"Dock" ] out:NULL] != 0) err = @"macOS a refusé.";
    } else err = @"Action inconnue.";
    return err ? @{ @"error": err } : @{ @"ok": @YES };
}

#pragma mark - Aiguillage

- (NSDictionary *)run:(NSString *)cmd args:(NSDictionary *)a progress:(void (^)(NSDictionary *))progress {
    if ([cmd isEqual:@"info"]) return [self info];
    if ([cmd isEqual:@"scan"]) return [self scan:progress];
    if ([cmd isEqual:@"clean"]) return [self clean:[a[@"ids"] isKindOfClass:[NSArray class]] ? a[@"ids"] : @[] progress:progress];
    if ([cmd isEqual:@"snapshots"]) return [self deleteSnapshots];
    if ([cmd isEqual:@"tree"]) return [self tree:progress];
    if ([cmd isEqual:@"trash"]) return [self trashOne:a[@"path"]];
    if ([cmd isEqual:@"startup"]) return [self startup];
    if ([cmd isEqual:@"setStartup"]) return [self setStartup:a[@"path"] on:[a[@"on"] boolValue]];
    if ([cmd isEqual:@"procs"]) return [self procs];
    if ([cmd isEqual:@"maintain"]) return [self maintain:a[@"what"]];
    return @{ @"error": @"Commande inconnue." };
}
@end
