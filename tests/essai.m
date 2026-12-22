// Essai du vrai moteur sur une machine jetable : lecture, puis nettoyage d'un faux cache.
#import "../src/Engine.h"
static int bad = 0;
static void check(NSString *what, BOOL ok) { printf("%s %s\n", ok ? "ok " : "NON", what.UTF8String); if (!ok) bad++; }
static BOOL there(NSString *p) { return [[NSFileManager defaultManager] fileExistsAtPath:p]; }
static void put(NSString *p, NSUInteger mb) {
    [[NSFileManager defaultManager] createDirectoryAtPath:p.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:NULL];
    NSMutableData *d = [NSMutableData dataWithLength:mb * 1000000];
    arc4random_buf(d.mutableBytes, d.length);
    [d writeToFile:p atomically:NO];
}
int main(void) { @autoreleasepool {
    NSString *home = NSHomeDirectory(), *cache = [home stringByAppendingPathComponent:@"Library/Caches/recure.essai"];
    NSString *doc = [home stringByAppendingPathComponent:@"recure-doc/precieux.bin"], *gros = [home stringByAppendingPathComponent:@"recure-gros/f.bin"];
    put([cache stringByAppendingPathComponent:@"a/b.bin"], 5); put(doc, 1); put(gros, 60);
    [[NSFileManager defaultManager] createSymbolicLinkAtPath:[cache stringByAppendingPathComponent:@"lien"] withDestinationPath:doc.stringByDeletingLastPathComponent error:NULL];
    RCEngine *e = [RCEngine new];
    e.confirm = ^BOOL(NSString *a, NSString *b, NSString *c) { return YES; };
    e.moveToTrash = ^NSString *(NSString *p) { NSError *r = nil; return [[NSFileManager defaultManager] trashItemAtURL:[NSURL fileURLWithPath:p] resultingItemURL:NULL error:&r] ? nil : r.localizedDescription; };

    NSDictionary *i = [e run:@"info" args:@{} progress:nil];
    printf("%s\n", i.description.UTF8String);
    check(@"info", [i[@"total"] longLongValue] > 0 && [i[@"ram"] longLongValue] > 0 && [i[@"uptime"] longLongValue] > 0);
    check(@"processus", [[e run:@"procs" args:@{} progress:nil][@"list"] count] >= 8);
    NSDictionary *st = [e run:@"startup" args:@{} progress:nil];
    printf("demarrage : %d\n", (int)[st[@"list"] count]);
    check(@"demarrage", st[@"list"] != nil);

    NSDate *t = [NSDate date];
    NSDictionary *s = [e run:@"scan" args:@{} progress:nil];
    printf("scan %.1fs\n", -t.timeIntervalSinceNow);
    NSString *mine = nil; int ci = 0;
    for (NSDictionary *c in s[@"cats"]) {
        int ei = 0; long long sum = 0;
        for (NSDictionary *x in c[@"entries"]) { sum += [x[@"size"] longLongValue]; if ([x[@"path"] isEqual:cache]) mine = [NSString stringWithFormat:@"%d/%d", ci, ei]; ei++; }
        printf("  %-11s %3d %8.1f Mo\n", [c[@"id"] UTF8String], ei, sum / 1e6); ci++;
    }
    check(@"faux cache trouve", mine != nil);
    NSDictionary *r = [e run:@"clean" args:@{ @"ids": mine ? @[ mine ] : @[] } progress:nil];
    printf("%s\n", r.description.UTF8String);
    check(@"cache vide", !there([cache stringByAppendingPathComponent:@"a/b.bin"]) && [r[@"freed"] longLongValue] >= 5000000);
    check(@"document intact", there(doc));

    t = [NSDate date];
    NSDictionary *tr = [e run:@"tree" args:@{} progress:nil];
    printf("arbre %.1fs, %.1f Go, refus %s\n", -t.timeIntervalSinceNow, [tr[@"root"][@"s"] doubleValue] / 1e9, [tr[@"denied"] description].UTF8String);
    check(@"arbre", [tr[@"root"][@"s"] longLongValue] > 1000000000);
    check(@"json", [NSJSONSerialization dataWithJSONObject:tr options:0 error:NULL] != nil);
    check(@"refus Documents", [e run:@"trash" args:@{ @"path": [home stringByAppendingPathComponent:@"Documents"] } progress:nil][@"error"] != nil);
    r = [e run:@"trash" args:@{ @"path": gros } progress:nil];
    printf("%s\n", r.description.UTF8String);
    check(@"corbeille", !there(gros) && r[@"trashed"] != nil);
} return bad ? 1 : 0; }
