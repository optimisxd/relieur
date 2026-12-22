#import <Foundation/Foundation.h>
#include <stdbool.h>

// Toute la logique, sans interface. Une instance, appelée hors du fil principal.
@interface RCEngine : NSObject
// Fournis par l'interface :
@property (copy) BOOL (^confirm)(NSString *title, NSString *text, NSString *button);
@property (copy) NSSet *(^runningApps)(void);          // identifiants + noms, en minuscules
@property (copy) BOOL (^appInstalled)(NSString *bundleID);
@property (copy) NSNumber *(^canQuitPid)(int pid);     // vrai si c'est une app de l'utilisateur
@property (copy) NSString *(^moveToTrash)(NSString *path); // nil si réussi, sinon l'erreur

- (NSDictionary *)run:(NSString *)cmd args:(NSDictionary *)args progress:(void (^)(NSDictionary *))progress;
- (void)cancel;
@end
