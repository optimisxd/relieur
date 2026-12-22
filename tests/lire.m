// Affiche le texte visible sur une capture d'écran.
#import <Cocoa/Cocoa.h>
#import <Vision/Vision.h>
int main(int c, char **v) { @autoreleasepool {
    VNRecognizeTextRequest *r = [[VNRecognizeTextRequest alloc] init];
    r.recognitionLanguages = @[ @"fr-FR" ];
    VNImageRequestHandler *h = [[VNImageRequestHandler alloc] initWithURL:[NSURL fileURLWithPath:@(v[1])] options:@{}];
    NSError *e = nil; [h performRequests:@[ r ] error:&e];
    if (e) printf("erreur %s\n", e.description.UTF8String);
    for (VNRecognizedTextObservation *o in r.results) printf("TXT %s\n", [[o topCandidates:1].firstObject string].UTF8String);
} return 0; }
