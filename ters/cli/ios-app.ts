// A page as a native iPhone app, no webview (C199e, NATIVE-APPS.md):
// `ters build-native-app --ios`. The same C as the Android app's (c.ts,
// `page: "ui"`: the page mounted, styled and laid out by c-layout.ts), on a
// screen of UIKit views drawn by Screen.m, which takes ters_ui's C calls
// directly (Objective-C, so no bridge is needed between it and C). The
// folder builds with build.sh on a Mac with Xcode: an app for the iPhone
// simulator, the "iOS app" workflow's check.

import { nativeAppId, type AppSound } from "./native-app.ts";

// ters_ui as c-layout.ts declares it, cut from the page's own C so the
// two can't differ.
export function tersUiDecl(c: string): string {
  const m = /typedef struct ters_ui \{[\s\S]*?\} ters_ui;/.exec(c);
  if (!m) throw new Error("the page's C has no ters_ui (was it made with page: \"ui\"?)");
  // And the types its gpu takes (G29f1): a canvas's frame's passes.
  const gpu = [/typedef struct \{ const char \*wgsl;[^}]*\} ters_draw_site;/, /typedef struct ters_drawn \{[^}]*\} ters_drawn;/, /typedef struct ters_pass \{[^}]*\} ters_pass;/].map((r) => r.exec(c)?.[0] ?? "");
  return [...gpu.filter(Boolean), m[0]].join("\n");
}

// A view hosts/ios.m draws (L235): its function's name and its inputs'
// kinds, in order.
export interface IosView { name: string; ins: string[] }

// What iOS shows in its dialog when a page asks for a permission (L236b);
// an app that asks without these stops.
const ASKABLE = ["NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSLocationWhenInUseUsageDescription"].map((k) => `  <key>${k}</key><string>This page asks for it.</string>\n`).join("");

const MIC = "  <key>NSMicrophoneUsageDescription</key><string>This page listens to it.</string>\n";

// `objc`: the program's hosts/ios.m, whose functions give the views of the
// platform's own the page places (`views`).
export function iosAppFolder(title: string, c: string, objc?: string, views: IosView[] = [], sound?: AppSound): Record<string, string | Uint8Array> {
  const id = nativeAppId(title);
  const asks = c.includes("lab_world_askPermission(");
  return {
    "page.c": c,
    "Screen.m": PAGE_M(tersUiDecl(c), foreignViews(views), !!sound),
    // The recordings the page plays (C217), copied into the app by build.sh.
    ...Object.fromEntries(Object.entries(sound?.files ?? {}).map(([a, b]) => [`recordings/${a}`, b])),
    ...(objc ? { "hosts.m": objc } : {}),
    "Info.plist": `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${id}</string>
  <key>CFBundleName</key><string>${xml(title)}</string>
  <key>CFBundleDisplayName</key><string>${xml(title)}</string>
  <key>CFBundleExecutable</key><string>page</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>MinimumOSVersion</key><string>15.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UIRequiredDeviceCapabilities</key><array><string>arm64</string></array>
  <key>UILaunchScreen</key><dict/>
${asks ? ASKABLE : sound?.mic ? MIC : ""}${sound ? "  <key>UIBackgroundModes</key><array><string>audio</string></array>\n" : ""}  <key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>
</dict>
</plist>
`,
    "build.sh": `#!/bin/sh
# The app for the iPhone simulator, as ${title}.app here (Xcode's command
# line tools). The page's C as C (c-layout.ts names a variable id, which
# Objective-C keeps for itself), Screen.m as Objective-C (named apart from page.c, since a Mac's disk doesn't tell page.o from Page.o); fibers by
# setjmp, since iOS has no ucontext.
set -e
cd "$(dirname "$0")"
SDK=\${SDK:-iphonesimulator}
ARCH=\${ARCH:-$(uname -m)}
TARGET=$ARCH-apple-ios15.0$([ "$SDK" = iphonesimulator ] && echo -simulator)
APP="${title.replace(/["$`\\]/g, "")}.app"
rm -rf "$APP" build && mkdir -p "$APP" build
xcrun -sdk "$SDK" clang -target "$TARGET" -c page.c -o build/page.o -O2 -ffp-contract=off -fwrapv -DLAB_FIBER_SJLJ -w
xcrun -sdk "$SDK" clang -target "$TARGET" -c Screen.m -o build/screen.o -O2 -fobjc-arc
HOSTS=
if [ -f hosts.m ]; then xcrun -sdk "$SDK" clang -target "$TARGET" -c hosts.m -o build/hosts.o -O2 -fobjc-arc; HOSTS=build/hosts.o; fi
xcrun -sdk "$SDK" clang -target "$TARGET" build/page.o build/screen.o $HOSTS -o "$APP/page" -fobjc-arc -fobjc-link-runtime -framework Foundation -framework UIKit -framework QuartzCore -framework CoreGraphics -framework AVFoundation -framework CoreLocation -framework UserNotifications -framework UniformTypeIdentifiers -lm
cp Info.plist "$APP/"
if [ -d recordings ]; then cp -R recordings/. "$APP/"; fi
codesign --force --sign - "$APP"
echo "$APP"
`,
    "README.md": `# ${title}, as a native iPhone app

Made by \`ters build-native-app --ios\` (NATIVE-APPS.md, C199e): the program
is C (page.c), which also styles and lays out its page, and the page is
UIKit's own views (Screen.m), with no webview. \`sh build.sh\` on a Mac with
Xcode builds ${title}.app for the iPhone simulator; then
\`xcrun simctl install booted "${title}.app"\` and
\`xcrun simctl launch booted ${id}\`. For a phone, the app needs signing
with your own team in Xcode.

To log a run for \`ters decisions --measure --replay\` (L280d):
\`SIMCTL_CHILD_TERS_LOG=log.json xcrun simctl launch booted ${id}\`, leave the
app (go to the home screen), and the log is
"$(xcrun simctl get_app_container booted ${id} data)/Library/Application Support/log.json".
On a phone, \`xcrun devicectl device process launch --environment-variables
'{"TERS_LOG":"log.json"}'\` and \`xcrun devicectl device copy from --domain-type
appDataContainer --domain-identifier ${id}\` do the same.
`,
  };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// The screen (C199e): each of ters_ui's calls is a function below, on the
// main thread, with views named by numbers from 1 as on Android
// (native-app.ts ACTIVITY, which this follows). Places and sizes are in
// points, which are the page's px as Android's dp are.
// Screen.m's call of hosts/ios.m's view by the name a box's tag gives
// (native-views.ts: the tag, the name and the inputs, each after U+001F),
// the inputs read back as their kinds; nil where none answers.
const OBJC_IN: Record<string, [string, (x: string) => string]> = {
  int: ["int64_t", (x) => `[${x} longLongValue]`], float: ["double", (x) => `[${x} doubleValue]`],
  text: ["NSString *", (x) => x], bool: ["BOOL", (x) => `[${x} isEqualToString:@"true"]`],
};
function foreignViews(views: IosView[]): string {
  const decls = views.map((v) => `UIView *${v.name}(${v.ins.map((k) => OBJC_IN[k]?.[0] ?? "NSString *").join(", ") || "void"});`);
  const calls = views.map((v) => `  if ([p[1] isEqualToString:@"${v.name}"] && p.count == ${v.ins.length + 2}) return ${v.name}(${v.ins.map((k, i) => (OBJC_IN[k]?.[1] ?? ((x: string) => x))(`p[${i + 2}]`)).join(", ")});`);
  return [...decls, "static UIView *foreignView(NSArray<NSString *> *p) {", ...calls, "  return nil;", "}"].join("\n");
}

// A page's sound (C217) through AVAudioEngine: one engine, a source node
// for each sound playing, whose render block (the audio thread) asks
// ters_sound_play for samples; a microphone is the input node's tap, kept
// in a ring the render block reads. The engine is changed on the main
// queue after the page's turn ends, never under the page's lock, since
// detaching a node waits for a render that may be waiting for the lock.
export const SOUND_M = String.raw`void ters_sound_say(int n, const char *why);
void ters_sound_play(int n, const float *in, float *out, int frames);
void ters_sound_play_stereo(int n, const float *in, const float *in2, float *out, float *out2, int frames);
int ters_sound_stereo(int n);
int ters_sound_heard(int n, double *in, double *out, double *by);
int ters_sound_recording(int n, const unsigned char *b, size_t len, double rate);
void ters_page_sound_latency(double s);
#include <stdatomic.h>
#define S_SOUNDS 64
#define S_RING 32768
typedef struct { float ring[S_RING]; _Atomic unsigned w, r; float heard[4096]; } s_ring;
static AVAudioEngine *SE;
static AVAudioSourceNode *s_nodes[S_SOUNDS];
static s_ring *s_rings[S_SOUNDS];
static int s_mic = -1, s_on[S_SOUNDS];
static NSTimer *s_timer;
static void s_say(int n, NSString *why) { ters_sound_say(n, why.UTF8String); }
static NSString *s_why(NSError *e) { return e.localizedDescription ?: @"no reason given"; }
// The session and the engine, once a sound plays; the session's rate is
// the one every sound plays at.
static BOOL s_session(int n) {
  if (SE) return YES;
  AVAudioSession *a = AVAudioSession.sharedInstance;
  NSError *e = nil;
  if (![a setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeDefault options:AVAudioSessionCategoryOptionDefaultToSpeaker | AVAudioSessionCategoryOptionMixWithOthers error:&e] || ![a setActive:YES error:&e]) { s_say(n, [@"this phone's sound couldn't start: " stringByAppendingString:s_why(e)]); return NO; }
  SE = [AVAudioEngine new];
  // Once a second, how loud each sound's input and output were.
  s_timer = [NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer *t) {
    for (int k = 0; k < S_SOUNDS; k++) { double i, o, b; if (s_on[k] && ters_sound_heard(k, &i, &o, &b)) printf("sound %d: in %.4f out %.4f changed %.4f\n", k, i, o, b); }
  }];
  return YES;
}
// The platform's sound latency (C260b): the session's figures, the
// output's and its buffer's, and the input's and its buffer's while the
// microphone plays; now and again half a second later, as the route
// settles.
static void s_latency(void) {
  AVAudioSession *a = AVAudioSession.sharedInstance;
  double d = a.outputLatency + a.IOBufferDuration + (s_mic >= 0 ? a.inputLatency + a.IOBufferDuration : 0);
  ters_page_sound_latency(d);
}
static void s_measure(void) {
  s_latency();
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC / 2), dispatch_get_main_queue(), ^{ if (SE.running) s_latency(); });
}
// The microphone into sound n's ring, in the input node's format as it
// comes (its first channel).
static void s_listen(int n) {
  AVAudioInputNode *in = SE.inputNode;
  AVAudioFormat *f = [in outputFormatForBus:0];
  if (f.sampleRate == 0 || f.channelCount == 0) { s_say(n, @"this phone has no microphone"); return; }
  if (s_mic >= 0 && s_mic != n) { s_say(n, @"another sound has the microphone"); return; }
  s_ring *r = s_rings[n];
  if (s_mic < 0) {
    [in installTapOnBus:0 bufferSize:512 format:f block:^(AVAudioPCMBuffer *b, AVAudioTime *when) {
      const float *x = b.floatChannelData ? b.floatChannelData[0] : 0;
      if (!x) return;
      unsigned w = atomic_load(&r->w);
      for (AVAudioFrameCount i = 0; i < b.frameLength; i++) r->ring[(w + i) % S_RING] = x[i];
      atomic_store(&r->w, w + b.frameLength);
    }];
    s_mic = n;
  }
  NSError *e = nil;
  if (!SE.running && ![SE startAndReturnError:&e]) { s_say(n, [@"the microphone couldn't start: " stringByAppendingString:s_why(e)]); return; }
  printf("sound %d hears the microphone\n", n);
  s_measure();
}
static void s_start(int n, BOOL mic, double rate) {
  if (!s_on[n] || s_nodes[n]) return;
  s_ring *r = s_rings[n];
  // Two channels for a sound in stereo (C269), its left and right.
  BOOL two = !!ters_sound_stereo(n);
  AVAudioFormat *f = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:rate channels:two ? 2 : 1];
  AVAudioSourceNode *node = [[AVAudioSourceNode alloc] initWithFormat:f renderBlock:^OSStatus(BOOL *silent, const AudioTimeStamp *t, AVAudioFrameCount frames, AudioBufferList *out) {
    float *o = out->mBuffers[0].mData, *o2 = two && out->mNumberBuffers > 1 ? out->mBuffers[1].mData : 0;
    for (AVAudioFrameCount at = 0; at < frames;) {
      AVAudioFrameCount k = frames - at < 4096 ? frames - at : 4096;
      const float *in = 0;
      if (mic) {
        // What the tap wrote, taken in order; silence while it is behind.
        unsigned w = atomic_load(&r->w), rd = atomic_load(&r->r);
        if (w - rd > S_RING) rd = w - S_RING;
        for (AVAudioFrameCount i = 0; i < k; i++) r->heard[i] = rd != w ? r->ring[rd++ % S_RING] : 0;
        atomic_store(&r->r, rd);
        in = r->heard;
      }
      ters_sound_play_stereo(n, in, 0, o + at, o2 ? o2 + at : 0, (int)k);
      at += k;
    }
    for (UInt32 b = o2 ? 2 : 1; b < out->mNumberBuffers; b++) memcpy(out->mBuffers[b].mData, o, frames * sizeof(float));
    return noErr;
  }];
  s_nodes[n] = node;
  [SE attachNode:node];
  [SE connect:node to:SE.mainMixerNode format:f];
  NSError *e = nil;
  if (!SE.running && ![SE startAndReturnError:&e]) { s_say(n, [@"the speaker couldn't start: " stringByAppendingString:s_why(e)]); return; }
  printf("sound %d playing at %.0f a second\n", n, rate);
  s_measure();
  if (!mic) return;
  AVAudioSessionRecordPermission p = AVAudioSession.sharedInstance.recordPermission;
  if (p == AVAudioSessionRecordPermissionGranted) { s_listen(n); return; }
  if (p == AVAudioSessionRecordPermissionDenied) { s_say(n, @"the microphone wasn't allowed: allow it in Settings, then tap again"); return; }
  // Asked for once; it plays silence till the person answers.
  printf("ask microphone\n");
  [AVAudioSession.sharedInstance requestRecordPermission:^(BOOL yes) {
    dispatch_async(dispatch_get_main_queue(), ^{
      printf("permission microphone %s\n", yes ? "yes" : "no");
      if (!s_on[n] || !s_nodes[n]) return;
      if (yes) s_listen(n); else s_say(n, @"the microphone wasn't allowed: allow it in Settings, then tap again");
    });
  }];
}
static void s_stop(int n) {
  if (s_on[n]) return;
  if (s_mic == n) { [SE.inputNode removeTapOnBus:0]; s_mic = -1; }
  AVAudioSourceNode *node = s_nodes[n];
  if (!node) return;
  s_nodes[n] = nil;
  [SE disconnectNodeOutput:node];
  [SE detachNode:node];
  printf("sound %d stopped\n", n);
}
// From the page, under its lock: sound n on or off. The rate is the
// session's; the engine changes once the page's turn is over.
static double u_sound(void *c, int n, int on, int mic, const char *a, size_t an) {
  if (n < 0 || n >= S_SOUNDS) { ters_sound_say(n, "too many sounds on one page"); return 0; }
  s_on[n] = on;
  if (!on) { dispatch_async(dispatch_get_main_queue(), ^{ s_stop(n); }); return 0; }
  if (!s_session(n)) { s_on[n] = 0; return 0; }
  double rate = AVAudioSession.sharedInstance.sampleRate;
  if (rate <= 0) rate = 48000;
  if (!s_rings[n]) s_rings[n] = calloc(1, sizeof(s_ring));
  atomic_store(&s_rings[n]->r, atomic_load(&s_rings[n]->w));
  if (!mic && a) {
    NSString *name = str(a, an);
    NSData *d = [NSData dataWithContentsOfFile:[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:name]];
    if (!d) { s_say(n, [name stringByAppendingString:@": no such recording in the app"]); s_on[n] = 0; return 0; }
    if (!ters_sound_recording(n, d.bytes, d.length, rate)) { s_on[n] = 0; return 0; }
  }
  BOOL m = !!mic;
  dispatch_async(dispatch_get_main_queue(), ^{ s_start(n, m, rate); });
  return rate;
}
`;

const PAGE_M = (decl: string, foreign: string, sound: boolean) => String.raw`// The page: made and laid out in C (page.c) and drawn with UIKit's views,
// which C asks for through ters_ui.
#import <UIKit/UIKit.h>
#import <QuartzCore/QuartzCore.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreLocation/CoreLocation.h>
#import <UserNotifications/UserNotifications.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <stdint.h>
#include <stdio.h>
#include <unistd.h>

${decl}
void *ters_ui_start(ters_ui *ui, double width, double height, int dark);
void ters_ui_resize(double width, double height, int dark);
int ters_ui_pointer(void *view, int kind, double x, double y);
int ters_page_event(int n, const char *value, size_t vn, const char *key, size_t kn, double x, double y, double seconds);
int ters_page_clock(void);
int ters_page_frame(void);
int ters_page_permission(int yes);
void ters_page_log_mark(void);

// The views of the platform's own hosts/ios.m draws (L235).
${foreign}

static UIColor *colour(uint32_t c) { return [UIColor colorWithRed:((c >> 16) & 255) / 255.0 green:((c >> 8) & 255) / 255.0 blue:(c & 255) / 255.0 alpha:(c >> 24) / 255.0]; }
static NSString *str(const char *s, size_t n) { return [[NSString alloc] initWithBytes:s length:n encoding:NSUTF8StringEncoding] ?: @""; }
static UIFont *fontOf(double size, int bold) { return [UIFont systemFontOfSize:size weight:bold ? UIFontWeightBold : UIFontWeightRegular]; }

@class TPage;
static TPage *P;
static void fire(int handler, NSString *value, NSString *key, double x, double y, double seconds);

// A box: its paint and its borders on single sides, pointer events heard,
// and (overflow: auto) what's inside it scrolled by a finger.
@interface TBox : UIView
@property (nonatomic) int num;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *pointers;
@property (nonatomic, strong) NSArray<CALayer *> *sideLayers;
@property (nonatomic) double sideWidths0, sideWidths1, sideWidths2, sideWidths3;
@property (nonatomic) double inside;
@property (nonatomic) CGFloat panFrom;
// display: contents (placed shown 2): no box of its own, so a touch on
// none of its views goes to what is below it.
@property (nonatomic) BOOL contents;
@end
@implementation TBox
- (UIView *)hitTest:(CGPoint)p withEvent:(UIEvent *)e { UIView *v = [super hitTest:p withEvent:e]; return v == self && self.contents ? nil : v; }
- (void)layoutSubviews {
  [super layoutSubviews];
  if (!self.sideLayers) return;
  CGRect b = self.bounds;
  CGFloat t = self.sideWidths0, r = self.sideWidths1, d = self.sideWidths2, l = self.sideWidths3;
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  self.sideLayers[0].frame = CGRectMake(b.origin.x, b.origin.y, b.size.width, t);
  self.sideLayers[1].frame = CGRectMake(b.origin.x + b.size.width - r, b.origin.y, r, b.size.height);
  self.sideLayers[2].frame = CGRectMake(b.origin.x, b.origin.y + b.size.height - d, b.size.width, d);
  self.sideLayers[3].frame = CGRectMake(b.origin.x, b.origin.y, l, b.size.height);
  [CATransaction commit];
}
- (void)point:(NSArray<NSString *> *)names touches:(NSSet<UITouch *> *)touches {
  CGPoint p = [touches.anyObject locationInView:self];
  for (NSString *n in names) { NSNumber *h = self.pointers[n]; if (h) fire(h.intValue, @"", @"", p.x, p.y, 0); }
}
- (void)touchesBegan:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { if (self.pointers.count) [self point:@[ @"pointerdown" ] touches:t]; else [super touchesBegan:t withEvent:e]; }
- (void)touchesMoved:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { if (self.pointers.count) [self point:@[ @"pointermove" ] touches:t]; else [super touchesMoved:t withEvent:e]; }
- (void)touchesEnded:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { if (self.pointers.count) [self point:@[ @"pointerup", @"pointerleave" ] touches:t]; else [super touchesEnded:t withEvent:e]; }
- (void)touchesCancelled:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { if (self.pointers.count) [self point:@[ @"pointercancel", @"pointerleave" ] touches:t]; else [super touchesCancelled:t withEvent:e]; }
- (void)pan:(UIPanGestureRecognizer *)g {
  if (g.state == UIGestureRecognizerStateBegan) self.panFrom = self.bounds.origin.y;
  CGFloat most = MAX(0, self.inside - self.bounds.size.height);
  CGRect b = self.bounds;
  b.origin.y = MAX(0, MIN(most, self.panFrom - [g translationInView:self].y));
  self.bounds = b;
}
@end

// A text: kept with its font, colour, alignment and line height, so a new
// text is shown the same way.
@interface TLabel : UILabel
@property (nonatomic) double size, line;
@property (nonatomic) int bold, align;
@property (nonatomic) uint32_t ink;
@property (nonatomic, copy) NSString *said;
- (void)show;
@end
@implementation TLabel
- (void)show {
  UIFont *f = fontOf(self.size > 0 ? self.size : 16, self.bold);
  NSMutableParagraphStyle *p = [NSMutableParagraphStyle new];
  p.alignment = self.align == 1 ? NSTextAlignmentCenter : self.align == 2 ? NSTextAlignmentRight : NSTextAlignmentLeft;
  p.lineBreakMode = NSLineBreakByWordWrapping;
  NSMutableDictionary *a = [@{ NSFontAttributeName: f, NSParagraphStyleAttributeName: p, NSForegroundColorAttributeName: colour(self.ink ? self.ink : 0xff000000) } mutableCopy];
  // A line line points high, its text in the middle (CSS's half leading).
  if (self.line > 0) { p.minimumLineHeight = self.line; p.maximumLineHeight = self.line; a[NSBaselineOffsetAttributeName] = @((self.line - f.lineHeight) / 4); }
  self.attributedText = [[NSAttributedString alloc] initWithString:self.said ?: @"" attributes:a];
}
- (void)drawTextInRect:(CGRect)r { r.size.height = [self sizeThatFits:CGSizeMake(r.size.width, CGFLOAT_MAX)].height; [super drawTextInRect:r]; }
@end

// A picture (an svg): its shapes, from ters_ui's draw ops, in points from
// its top left; a finger on it goes to the page, which finds the shape.
@interface TPicture : TBox
@property (nonatomic, strong) NSData *ops;
- (void)finger:(int)kind touches:(NSSet<UITouch *> *)t;
@end
@interface TPage : UIViewController <UITextFieldDelegate, UITextViewDelegate>
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, UIView *> *views;
@property (nonatomic) int next;
@property (nonatomic) BOOL quiet, ticking, paused;
@property (nonatomic, strong) UIScrollView *scroll;
@property (nonatomic, strong) UIView *page;
@property (nonatomic) double width, height;
@property (nonatomic) int dark;
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, NSMutableDictionary<NSString *, NSNumber *> *> *moments, *heard;
@property (nonatomic, strong) NSMutableArray *frameLinks;
@property (nonatomic, strong) CADisplayLink *clock;
- (void)tick;
- (void)frames:(UIView *)v handler:(int)h;
- (void)check:(NSArray<NSString *> *)taps;
@end

// A frame event's clock: once each frame while its view is on the
// screen, with the seconds since the frame before.
@interface TFrames : NSObject
@property (nonatomic, weak) UIView *view;
@property (nonatomic) int handler;
@property (nonatomic) BOOL seen;
@property (nonatomic) CFTimeInterval last;
- (void)frame:(CADisplayLink *)l;
@end

static void fire(int handler, NSString *value, NSString *key, double x, double y, double seconds) {
  const char *v = value.UTF8String, *k = key.UTF8String;
  ters_page_event(handler, v, strlen(v), k, strlen(k), x, y, seconds);
  [P tick];
}


static UIView *V(void *v) { return P.views[@((int)(intptr_t)v)]; }
static void *put(UIView *v) { int n = P.next++; P.views[@(n)] = v; if ([v isKindOfClass:[TBox class]]) ((TBox *)v).num = n; return (void *)(intptr_t)n; }

static void *u_box(void *c, const char *tag, size_t n) {
  NSString *t = str(tag, n);
  if ([t isEqualToString:@"input"]) {
    UITextField *f = [UITextField new];
    f.delegate = P;
    [f addTarget:P action:@selector(typed:) forControlEvents:UIControlEventEditingChanged];
    return put(f);
  }
  if ([t isEqualToString:@"textarea"]) { UITextView *f = [UITextView new]; f.delegate = P; f.backgroundColor = UIColor.clearColor; f.textContainerInset = UIEdgeInsetsZero; return put(f); }
  // A view of the platform's own (L235, native-views.ts): the tag names
  // hosts/ios.m's function and gives its inputs; the view it gives is the
  // box. One that can't be had says why where it would be.
  if ([t hasPrefix:@"ters-view\x1f"]) {
    NSArray<NSString *> *p = [t componentsSeparatedByString:@"\x1f"];
    UIView *v = p.count > 1 ? foreignView(p) : nil;
    if (v) return put(v);
    printf("view %s: hosts/ios.m has none\n", p.count > 1 ? p[1].UTF8String : "?");
    TLabel *l = [TLabel new]; l.numberOfLines = 0; l.said = [NSString stringWithFormat:@"This view can't be shown here: hosts/ios.m has no %@", p.count > 1 ? p[1] : @"view"]; [l show];
    return put(l);
  }
  if ([t isEqualToString:@"svg"]) { TPicture *p = [TPicture new]; p.opaque = NO; p.backgroundColor = UIColor.clearColor; p.contentMode = UIViewContentModeRedraw; p.clipsToBounds = YES; return put(p); }
  return put([TBox new]);
}
static void *u_text(void *c, const char *s, size_t n) { TLabel *l = [TLabel new]; l.numberOfLines = 0; l.said = str(s, n); [l show]; return put(l); }
static void u_set_text(void *c, void *v, const char *s, size_t n) { UIView *x = V(v); if ([x isKindOfClass:[TLabel class]]) { ((TLabel *)x).said = str(s, n); [(TLabel *)x show]; } }
static void u_set_value(void *c, void *v, const char *s, size_t n) {
  UIView *x = V(v); NSString *t = str(s, n);
  P.quiet = YES;
  if ([x isKindOfClass:[UITextField class]] && ![((UITextField *)x).text isEqualToString:t]) ((UITextField *)x).text = t;
  if ([x isKindOfClass:[UITextView class]] && ![((UITextView *)x).text isEqualToString:t]) ((UITextView *)x).text = t;
  P.quiet = NO;
}
// An input's hint (placeholder, C320c).
static void u_hint(void *c, void *v, const char *s, size_t n) { UIView *x = V(v); if ([x isKindOfClass:[UITextField class]]) ((UITextField *)x).placeholder = n ? str(s, n) : nil; }
static void u_append(void *c, void *p, void *k) { UIView *a = V(p), *b = V(k); if (a && b) [a addSubview:b]; }
static void u_clear(void *c, void *v) { for (UIView *k in [V(v).subviews copy]) [k removeFromSuperview]; }
static void u_gone(void *c, void *v) { NSNumber *n = @((int)(intptr_t)v); [P.views removeObjectForKey:n]; [P.moments removeObjectForKey:n]; [P.heard removeObjectForKey:n]; }
static void u_place(void *c, void *v, double x, double y, double w, double h, int shown) {
  UIView *a = V(v);
  if (!a) return;
  a.hidden = !shown;
  if ([a isKindOfClass:[TBox class]]) ((TBox *)a).contents = shown == 2;
  CGRect b = a.bounds;
  a.center = CGPointMake(x + w / 2, y + h / 2);
  a.bounds = CGRectMake(b.origin.x, b.origin.y, w, h);
  [a setNeedsLayout];
  if ([a isKindOfClass:[TLabel class]]) [a setNeedsDisplay];
}
static void u_paint(void *c, void *v, uint32_t bg, double radius, double border, uint32_t bc) {
  UIView *a = V(v);
  if (!a || [a isKindOfClass:[TLabel class]]) return;
  a.layer.backgroundColor = bg >> 24 ? colour(bg).CGColor : nil;
  a.layer.cornerRadius = radius;
  a.layer.borderWidth = border;
  a.layer.borderColor = border > 0 ? colour(bc).CGColor : nil;
}
static void u_sides(void *c, void *v, const double *w, uint32_t col) {
  UIView *a = V(v);
  if (![a isKindOfClass:[TBox class]]) return;
  TBox *b = (TBox *)a;
  if (!b.sideLayers) { NSMutableArray *ls = [NSMutableArray new]; for (int i = 0; i < 4; i++) { CALayer *l = [CALayer layer]; [b.layer addSublayer:l]; [ls addObject:l]; } b.sideLayers = ls; }
  b.sideWidths0 = w[0]; b.sideWidths1 = w[1]; b.sideWidths2 = w[2]; b.sideWidths3 = w[3];
  for (CALayer *l in b.sideLayers) l.backgroundColor = colour(col).CGColor;
  [b setNeedsLayout];
}
static void u_font(void *c, void *v, double size, int bold, uint32_t color, int align, double line) {
  UIView *a = V(v);
  if ([a isKindOfClass:[TLabel class]]) { TLabel *l = (TLabel *)a; l.size = size; l.bold = bold; l.ink = color; l.align = align; l.line = line; [l show]; return; }
  UIFont *f = fontOf(size, bold);
  NSTextAlignment al = align == 1 ? NSTextAlignmentCenter : align == 2 ? NSTextAlignmentRight : NSTextAlignmentLeft;
  if ([a isKindOfClass:[UITextField class]]) { UITextField *t = (UITextField *)a; t.font = f; t.textColor = colour(color); t.textAlignment = al; }
  if ([a isKindOfClass:[UITextView class]]) { UITextView *t = (UITextView *)a; t.font = f; t.textColor = colour(color); t.textAlignment = al; }
}
// A text's width in points and its number of lines, wrapped at width.
static void u_measure(void *c, const char *s, size_t n, double size, int bold, double width, double *w, int *lines) {
  UIFont *f = fontOf(size, bold);
  NSString *t = str(s, n);
  NSDictionary *a = @{ NSFontAttributeName: f };
  CGFloat one = ceil([t sizeWithAttributes:a].width * 2) / 2;
  if (width <= 0 || one <= width) { *w = one; *lines = 1; return; }
  CGRect r = [t boundingRectWithSize:CGSizeMake(width, CGFLOAT_MAX) options:NSStringDrawingUsesLineFragmentOrigin attributes:a context:nil];
  *w = ceil(r.size.width);
  *lines = MAX(1, (int)lround(r.size.height / f.lineHeight));
}
static void u_page(void *c, double w, double h, uint32_t bg) {
  P.page.frame = CGRectMake(0, 0, w, h);
  P.scroll.contentSize = CGSizeMake(w, h);
  P.view.backgroundColor = P.scroll.backgroundColor = colour(bg | 0xff000000);
}
static void u_draw(void *c, void *v, const double *ops, size_t n) { UIView *a = V(v); if ([a isKindOfClass:[TPicture class]]) { ((TPicture *)a).ops = [NSData dataWithBytes:ops length:n * sizeof *ops]; [a setNeedsDisplay]; } }
static void u_clip(void *c, void *v, int on) { V(v).clipsToBounds = on != 0; }
// A box that scrolls what's inside it (overflow: auto), inside points high.
static void u_scroll(void *c, void *v, double inside) {
  UIView *a = V(v);
  if (![a isKindOfClass:[TBox class]]) return;
  TBox *b = (TBox *)a;
  BOOL known = b.inside > 0;
  b.inside = inside;
  CGRect r = b.bounds; r.origin.y = MAX(0, MIN(r.origin.y, inside - r.size.height)); b.bounds = r;
  if (!known) [b addGestureRecognizer:[[UIPanGestureRecognizer alloc] initWithTarget:b action:@selector(pan:)]];
}
// A box marked reveal (C320b): the box round it that scrolls, or the
// page, scrolled the least that shows top to bottom, its top when it
// can't show both.
static void u_reveal(void *c, void *v, double top, double bottom) {
  if (!v) { [P.scroll scrollRectToVisible:CGRectMake(0, top, 1, MAX(1, bottom - top)) animated:NO]; return; }
  UIView *a = V(v);
  if (![a isKindOfClass:[TBox class]]) return;
  TBox *b = (TBox *)a;
  CGRect r = b.bounds;
  double h = r.size.height, now = r.origin.y;
  if (bottom - now > h) now = bottom - h;
  if (top < now) now = top;
  r.origin.y = MAX(0, MIN(now, MAX(0, b.inside - h))); b.bounds = r;
}
static void u_listen(void *c, void *v, const char *e, size_t n, int h) {
  UIView *a = V(v);
  NSString *ev = str(e, n);
  if (![ev isEqualToString:@"frame"]) printf("listen %s on %d%s\n", ev.UTF8String, (int)(intptr_t)v, a ? "" : " (no view)");
  if (!a) return;
  NSNumber *num = @((int)(intptr_t)v);
  if (!P.heard[num]) P.heard[num] = [NSMutableDictionary new];
  P.heard[num][ev] = @(h);
  if ([ev isEqualToString:@"click"]) { a.userInteractionEnabled = YES; [a addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:P action:@selector(tapped:)]]; }
  else if ([ev hasPrefix:@"pointer"] && [a isKindOfClass:[TBox class]] && ![a isKindOfClass:[TPicture class]]) {
    TBox *b = (TBox *)a;
    if (!b.pointers) b.pointers = [NSMutableDictionary new];
    b.pointers[ev] = @(h);
  } else if ([ev isEqualToString:@"frame"]) [P frames:a handler:h];
  else if ([ev isEqualToString:@"back"] || [ev isEqualToString:@"pause"] || [ev isEqualToString:@"resume"]) {
    if (!P.moments[num]) P.moments[num] = [NSMutableDictionary new];
    P.moments[num][ev] = @(h);
  }
}
// A box's shape (clip-path: polygon): n points in its box, which cut its
// paint and what's inside it; n 0 is its own box again.
static void u_outline(void *c, void *v, const double *xy, size_t n) {
  UIView *a = V(v);
  if (!a) return;
  if (n < 3) { a.layer.mask = nil; return; }
  UIBezierPath *p = [UIBezierPath bezierPath];
  for (size_t i = 0; i < n; i++) { CGPoint q = CGPointMake(xy[2 * i], xy[2 * i + 1]); if (i) [p addLineToPoint:q]; else [p moveToPoint:q]; }
  [p closePath];
  CAShapeLayer *m = [CAShapeLayer layer];
  m.path = p.CGPath;
  a.layer.mask = m;
}
// Asking the person for a permission (L236b): 1 when they have given it,
// 0 when they said no before or iOS has no name for it, or else iOS's own
// dialog asks them and -1 now; their answer goes on to the handler that
// asked, which waits for it (ters_page_permission).
static void shown(NSString *when);
static void answered(NSString *what, BOOL yes) {
  dispatch_async(dispatch_get_main_queue(), ^{
    printf("permission %s %s\n", what.UTF8String, yes ? "yes" : "no");
    ters_page_permission(yes);
    [P tick];
    shown(@"after the answer");
  });
}
@interface TWhere : NSObject <CLLocationManagerDelegate>
@property (nonatomic, strong) CLLocationManager *m;
@end
static TWhere *W;
@implementation TWhere
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)m {
  CLAuthorizationStatus s = m.authorizationStatus;
  if (s == kCLAuthorizationStatusNotDetermined) return;
  answered(@"location", s == kCLAuthorizationStatusAuthorizedWhenInUse || s == kCLAuthorizationStatusAuthorizedAlways);
  W = nil;
}
@end
// The person's files (L284, C313): a folder they pick in iOS's document
// picker, its files the page's from then on, as a browser's picked
// folder is (the app goes into it, held by its security-scoped URL);
// none picked is no, and the files stay the app's own.
@interface TPicked : NSObject <UIDocumentPickerDelegate>
@end
static TPicked *F;
static NSURL *picked;
@implementation TPicked
- (void)documentPicker:(UIDocumentPickerViewController *)c didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  NSURL *u = urls.firstObject;
  BOOL yes = u && [u startAccessingSecurityScopedResource] && chdir(u.fileSystemRepresentation) == 0;
  if (yes) { [picked stopAccessingSecurityScopedResource]; picked = u; }
  answered(@"files", yes);
  F = nil;
}
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)c { answered(@"files", NO); F = nil; }
@end
// A file the page offers or asks for (L271c): one offered is written in
// the app's temporary folder, then handed to iOS's share sheet (Save to
// Files among its choices); one asked for is chosen in the document
// picker and read from the copy it makes.
void ters_page_chosen(const char *path);
@interface TChosen : NSObject <UIDocumentPickerDelegate>
@end
static TChosen *C;
@implementation TChosen
- (void)documentPicker:(UIDocumentPickerViewController *)c didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  NSURL *u = urls.firstObject;
  if (u) ters_page_chosen(u.fileSystemRepresentation);
  answered(@"ask for file", u != nil);
  C = nil;
}
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)c { answered(@"ask for file", NO); C = nil; }
@end
static int u_ask(void *c, const char *s, size_t n) {
  NSString *what = str(s, n);
  if ([what hasPrefix:@"offer file:"]) {
    NSString *at = [NSTemporaryDirectory() stringByAppendingPathComponent:[what substringFromIndex:11]];
    ters_page_chosen(at.fileSystemRepresentation);
    return 1;
  }
  if ([what hasPrefix:@"offered:"]) {
    NSURL *u = [NSURL fileURLWithPath:[what substringFromIndex:8]];
    printf("offered %s\n", u.lastPathComponent.UTF8String);
    dispatch_async(dispatch_get_main_queue(), ^{
      UIActivityViewController *a = [[UIActivityViewController alloc] initWithActivityItems:@[u] applicationActivities:nil];
      a.popoverPresentationController.sourceView = P.view;
      [P presentViewController:a animated:YES completion:nil];
    });
    return 1;
  }
  if ([what hasPrefix:@"ask for file:"]) {
    if (C) return 0;
    printf("ask %s\n", what.UTF8String);
    C = [TChosen new];
    UIDocumentPickerViewController *d = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[UTTypeItem] asCopy:YES];
    d.delegate = C;
    [P presentViewController:d animated:YES completion:nil];
    return -1;
  }
  if ([what isEqualToString:@"files"]) {
    if (F) return 0;
    printf("ask %s\n", what.UTF8String);
    F = [TPicked new];
    UIDocumentPickerViewController *d = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[UTTypeFolder]];
    d.delegate = F;
    [P presentViewController:d animated:YES completion:nil];
    return -1;
  }
  if ([what isEqualToString:@"camera"] || [what isEqualToString:@"microphone"]) {
    AVMediaType t = [what isEqualToString:@"camera"] ? AVMediaTypeVideo : AVMediaTypeAudio;
    AVAuthorizationStatus a = [AVCaptureDevice authorizationStatusForMediaType:t];
    if (a == AVAuthorizationStatusAuthorized) return 1;
    if (a != AVAuthorizationStatusNotDetermined) return 0;
    printf("ask %s\n", what.UTF8String);
    [AVCaptureDevice requestAccessForMediaType:t completionHandler:^(BOOL yes) { answered(what, yes); }];
    return -1;
  }
  if ([what isEqualToString:@"location"]) {
    CLLocationManager *m = [CLLocationManager new];
    CLAuthorizationStatus a = m.authorizationStatus;
    if (a == kCLAuthorizationStatusAuthorizedWhenInUse || a == kCLAuthorizationStatusAuthorizedAlways) return 1;
    if (a != kCLAuthorizationStatusNotDetermined || W) return 0;
    printf("ask %s\n", what.UTF8String);
    W = [TWhere new];
    W.m = m;
    m.delegate = W;
    [m requestWhenInUseAuthorization];
    return -1;
  }
  if ([what isEqualToString:@"notifications"]) {
    // iOS answers at once, without a dialog, when they were asked before.
    printf("ask %s\n", what.UTF8String);
    [UNUserNotificationCenter.currentNotificationCenter requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge completionHandler:^(BOOL yes, NSError *e) { answered(what, yes); }];
    return -1;
  }
  return 0;
}
${sound ? SOUND_M : ""}
static ters_ui U = { 0, u_box, u_text, u_set_text, u_set_value, u_append, u_clear, u_listen, u_gone, u_place, u_paint, u_font, u_measure, u_page, u_draw, u_clip, u_scroll, u_sides, u_outline, u_ask, ${sound ? "u_sound" : "0"}, 0, u_reveal, u_hint };

@implementation TPage
- (void)viewDidLoad {
  [super viewDidLoad];
  P = self;
  self.views = [NSMutableDictionary new]; self.moments = [NSMutableDictionary new]; self.heard = [NSMutableDictionary new]; self.frameLinks = [NSMutableArray new];
  self.next = 1;
  self.scroll = [[UIScrollView alloc] initWithFrame:self.view.bounds];
  self.scroll.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  self.scroll.alwaysBounceVertical = YES;
  self.scroll.delaysContentTouches = NO;
  [self.view addSubview:self.scroll];
  self.page = [UIView new];
  [self.scroll addSubview:self.page];
  self.dark = self.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark;
  self.width = self.view.bounds.size.width;
  self.height = self.view.bounds.size.height;
  UIView *root = V(ters_ui_start(&U, self.width, self.height, self.dark));
  if (root) [self.page addSubview:root];
  else { UILabel *l = [UILabel new]; l.text = @"This page has no answer to draw."; [l sizeToFit]; [self.page addSubview:l]; }
  NSNotificationCenter *nc = NSNotificationCenter.defaultCenter;
  [nc addObserver:self selector:@selector(left) name:UIApplicationWillResignActiveNotification object:nil];
  [nc addObserver:self selector:@selector(back) name:UIApplicationDidBecomeActiveNotification object:nil];
  [self tick];
}
// Inside the safe area, the page as wide (and its 100vh as high) as
// what's left.
- (void)viewDidLayoutSubviews {
  [super viewDidLayoutSubviews];
  UIEdgeInsets i = self.view.safeAreaInsets;
  [self resize:self.view.bounds.size.width - i.left - i.right high:self.view.bounds.size.height - i.top - i.bottom dark:self.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark];
}
- (void)traitCollectionDidChange:(UITraitCollection *)before { [super traitCollectionDidChange:before]; [self.view setNeedsLayout]; }
- (void)resize:(double)w high:(double)h dark:(int)d {
  if (fabs(w - self.width) < 0.5 && fabs(h - self.height) < 0.5 && d == self.dark) return;
  self.width = w; self.height = h; self.dark = d;
  ters_ui_resize(w, h, d);
}
// The platform's moments (L236): the app left and come back to. iOS has
// no back button, so "back" is never heard.
- (BOOL)moment:(NSString *)name {
  BOOL heard = NO;
  for (NSDictionary *m in [self.moments.allValues copy]) { NSNumber *h = m[name]; if (h) { fire(h.intValue, @"", @"", 0, 0, 0); heard = YES; } }
  return heard;
}
// Left, the app may be stopped without exiting: a log kept (TERS_LOG,
// L280d) is a whole file from here.
- (void)left { self.paused = YES; [self moment:@"pause"]; ters_page_log_mark(); }
- (void)back { if (self.paused) { self.paused = NO; [self moment:@"resume"]; } }
// While what the page shows reads the clock, it runs again each frame.
- (void)tick {
  if (self.ticking || !ters_page_clock()) return;
  self.ticking = YES;
  self.clock = [CADisplayLink displayLinkWithTarget:self selector:@selector(frame:)];
  [self.clock addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}
- (void)frame:(CADisplayLink *)l { if (!ters_page_frame()) { [l invalidate]; self.clock = nil; self.ticking = NO; } }
// Once each frame while the view is on the screen, with the seconds since
// the frame before (0 the first time), as a browser's frame event.
- (void)frames:(UIView *)v handler:(int)h {
  TFrames *f = [TFrames new];
  f.view = v; f.handler = h; f.last = -1;
  [[CADisplayLink displayLinkWithTarget:f selector:@selector(frame:)] addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}
- (NSNumber *)handler:(NSString *)event of:(UIView *)v { NSNumber *n = nil; for (NSNumber *k in self.views) if (self.views[k] == v) n = k; return n ? self.heard[n][event] : nil; }
- (void)tapped:(UITapGestureRecognizer *)g { NSNumber *h = [self handler:@"click" of:g.view]; if (h) { printf("event %d\n", h.intValue); fire(h.intValue, @"", @"", 0, 0, 0); } }
- (void)typed:(UITextField *)f { if (self.quiet) return; NSNumber *h = [self handler:@"input" of:f]; if (h) fire(h.intValue, f.text ?: @"", @"", 0, 0, 0); }
- (void)textViewDidChange:(UITextView *)t { if (self.quiet) return; NSNumber *h = [self handler:@"input" of:t]; if (h) fire(h.intValue, t.text ?: @"", @"", 0, 0, 0); }
- (BOOL)textFieldShouldReturn:(UITextField *)f { NSNumber *h = [self handler:@"keydown" of:f]; if (h) fire(h.intValue, f.text ?: @"", @"Enter", 0, 0, 0); return NO; }

// For a check without a person (the "iOS app" workflow): -ters-taps
// "Roll|Throw 100" taps, a second apart, each view listening for clicks
// whose texts read so, and the texts shown are printed before and after.
static NSString *textsOf(UIView *v) {
  if ([v isKindOfClass:[UILabel class]]) return ((UILabel *)v).text ?: @"";
  if ([v isKindOfClass:[UITextField class]]) return [NSString stringWithFormat:@"[%@]", ((UITextField *)v).text ?: @""];
  NSMutableArray *a = [NSMutableArray new];
  for (UIView *k in v.subviews) { if (k.hidden) continue; NSString *t = textsOf(k); if (t.length) [a addObject:t]; }
  return [a componentsJoinedByString:@" "];
}
// And where the first texts are on the screen, in points.
// The text fields, in the page's order.
static void fieldsOf(UIView *v, NSMutableArray<UITextField *> *out) {
  if (v.hidden) return;
  if ([v isKindOfClass:[UITextField class]]) { [out addObject:(UITextField *)v]; return; }
  for (UIView *k in v.subviews) fieldsOf(k, out);
}
static void placed(UIView *v, NSMutableArray *out) {
  if (out.count >= 12 || v.hidden) return;
  if ([v isKindOfClass:[UILabel class]] && ((UILabel *)v).text.length) {
    CGRect r = [v convertRect:v.bounds toView:nil];
    [out addObject:[NSString stringWithFormat:@"%@ at %.0f,%.0f %.0fx%.0f", ((UILabel *)v).text, r.origin.x, r.origin.y, r.size.width, r.size.height]];
  }
  for (UIView *k in v.subviews) placed(k, out);
}
static void shown(NSString *when) {
  NSMutableArray *at = [NSMutableArray new];
  placed(P.page, at);
  int shaped = 0;
  for (UIView *v in P.views.allValues) if (v.layer.mask && !v.hidden) shaped++;
  printf("---- %s\n%s\n%s\nshaped boxes (clip-path): %d\n", when.UTF8String, textsOf(P.page).UTF8String, [at componentsJoinedByString:@"\n"].UTF8String, shaped);
  fflush(stdout);
}
- (void)check:(NSArray<NSString *> *)taps {
  if (!taps.count) return;
  NSString *t = taps[0];
  NSArray *rest = [taps subarrayWithRange:NSMakeRange(1, taps.count - 1)];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
    BOOL done = NO;
    // "type N text": the Nth text field (from 1) typed into, as a person
    // would, its input handler told.
    if ([t hasPrefix:@"type "]) {
      NSArray<NSString *> *w = [t componentsSeparatedByString:@" "];
      NSMutableArray<UITextField *> *fs = [NSMutableArray new];
      fieldsOf(self.page, fs);
      NSInteger n = w.count > 2 ? w[1].integerValue : 0;
      if (n >= 1 && n <= (NSInteger)fs.count) {
        UITextField *f = fs[n - 1];
        f.text = [[w subarrayWithRange:NSMakeRange(2, w.count - 2)] componentsJoinedByString:@" "];
        [self typed:f];
        done = YES;
      }
    }
    for (NSNumber *k in [self.heard.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
      NSNumber *h = self.heard[k][@"click"];
      if (!h || done || ![textsOf(self.views[k]) isEqualToString:t]) continue;
      fire(h.intValue, @"", @"", 0, 0, 0);
      done = YES;
    }
    if (!done) printf("tap %s: no such view\n", t.UTF8String);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      shown([NSString stringWithFormat:@"after tapping %@", t]);
      [self check:rest];
    });
  });
}
@end

@implementation TPicture
- (void)touchesBegan:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { [self finger:0 touches:t]; }
- (void)touchesMoved:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { [self finger:1 touches:t]; }
- (void)touchesEnded:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { [self finger:2 touches:t]; }
- (void)touchesCancelled:(NSSet<UITouch *> *)t withEvent:(UIEvent *)e { [self finger:3 touches:t]; }
- (void)finger:(int)kind touches:(NSSet<UITouch *> *)t {
  CGPoint p = [t.anyObject locationInView:self];
  ters_ui_pointer((void *)(intptr_t)self.num, kind, p.x, p.y);
  [P tick];
}
- (void)drawRect:(CGRect)rect {
  CGContextRef c = UIGraphicsGetCurrentContext();
  const double *o = self.ops.bytes;
  size_t n = self.ops.length / sizeof *o;
  CGMutablePathRef p = CGPathCreateMutable();
  for (size_t i = 0; i < n;) {
    switch ((int)o[i++]) {
      case 1: CGPathMoveToPoint(p, NULL, o[i], o[i + 1]); i += 2; break;
      case 2: CGPathAddLineToPoint(p, NULL, o[i], o[i + 1]); i += 2; break;
      case 3: CGPathAddCurveToPoint(p, NULL, o[i], o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 5]); i += 6; break;
      case 4: CGPathCloseSubpath(p); break;
      case 5: {
        uint32_t fill = (uint32_t)(int64_t)o[i], stroke = (uint32_t)(int64_t)o[i + 1];
        int join = (int)o[i + 5];
        double w = o[i + 2];
        if (fill >> 24) { CGContextAddPath(c, p); CGContextSetFillColorWithColor(c, colour(fill).CGColor); CGContextFillPath(c); }
        if (stroke >> 24 && w > 0) {
          CGContextAddPath(c, p);
          CGContextSetStrokeColorWithColor(c, colour(stroke).CGColor);
          CGContextSetLineWidth(c, w);
          CGContextSetLineJoin(c, join == 1 ? kCGLineJoinRound : join == 2 ? kCGLineJoinBevel : kCGLineJoinMiter);
          if (o[i + 3] > 0) { CGFloat d[2] = { o[i + 3], o[i + 4] > 0 ? o[i + 4] : o[i + 3] }; CGContextSetLineDash(c, 0, d, 2); } else CGContextSetLineDash(c, 0, NULL, 0);
          CGContextStrokePath(c);
        }
        i += 6;
        CGPathRelease(p);
        p = CGPathCreateMutable();
        break;
      }
      case 6: {
        // A text (c-layout.ts tl_shapes): its anchor point, size, colour,
        // anchor, weight and UTF-8 bytes; x y its baseline.
        size_t k = (size_t)o[i + 6];
        char *b = malloc(k + 1);
        for (size_t j = 0; j < k; j++) b[j] = (char)(int)o[i + 7 + j];
        UIFont *f = fontOf(o[i + 2], o[i + 5] != 0);
        NSString *s = str(b, k);
        free(b);
        NSDictionary *a = @{ NSFontAttributeName: f, NSForegroundColorAttributeName: colour((uint32_t)(int64_t)o[i + 3]) };
        CGFloat w = [s sizeWithAttributes:a].width, x = o[i] - (o[i + 4] == 1 ? w / 2 : o[i + 4] == 2 ? w : 0);
        [s drawAtPoint:CGPointMake(x, o[i + 1] - f.ascender) withAttributes:a];
        i += 7 + k;
        break;
      }
      case 7: {
        // A canvas's disk (G2): its middle, radius and colour.
        double r = o[i + 2];
        CGContextSetFillColorWithColor(c, colour((uint32_t)(int64_t)o[i + 3]).CGColor);
        CGContextFillEllipseInRect(c, CGRectMake(o[i] - r, o[i + 1] - r, 2 * r, 2 * r));
        i += 4;
        break;
      }
      case 8: {
        // A canvas's segment: its ends, width and colour, ends flat.
        CGPoint e[2] = { CGPointMake(o[i], o[i + 1]), CGPointMake(o[i + 2], o[i + 3]) };
        CGContextSetStrokeColorWithColor(c, colour((uint32_t)(int64_t)o[i + 5]).CGColor);
        CGContextSetLineWidth(c, o[i + 4]);
        CGContextSetLineCap(c, kCGLineCapButt);
        CGContextSetLineDash(c, 0, NULL, 0);
        CGContextStrokeLineSegments(c, e, 2);
        i += 6;
        break;
      }
      default: i = n;
    }
  }
  CGPathRelease(p);
}
@end

@implementation TFrames
- (void)frame:(CADisplayLink *)l {
  UIView *v = self.view;
  if (v && v.window) {
    self.seen = YES;
    double seconds = self.last < 0 ? 0 : l.timestamp - self.last;
    self.last = l.timestamp;
    fire(self.handler, @"", @"", 0, 0, seconds);
  } else if (self.seen || !v) [l invalidate];
}
@end

@interface TApp : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end
@implementation TApp
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
  self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
  TPage *page = [TPage new];
  self.window.rootViewController = page;
  [self.window makeKeyAndVisible];
  NSString *taps = [NSUserDefaults.standardUserDefaults stringForKey:@"ters-taps"];
  if (taps) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{ shown(@"started"); [page check:[[taps componentsSeparatedByString:@"|"] filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"length > 0"]]]; });
  return YES;
}
@end

int main(int argc, char *argv[]) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  // What the page keeps (the world's files, a page's saved values) goes in
  // the app's Application Support, not beside the app, which is read-only.
  @autoreleasepool {
    NSURL *d = [NSFileManager.defaultManager URLForDirectory:NSApplicationSupportDirectory inDomain:NSUserDomainMask appropriateForURL:nil create:YES error:nil];
    if (d && chdir(d.fileSystemRepresentation)) perror(d.fileSystemRepresentation);
  }
  @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass([TApp class])); }
}
`;
