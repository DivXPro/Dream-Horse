#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>

static const NSTimeInterval holdDuration = 2.0;

@interface DHQuitHint : NSVisualEffectView
@end

@implementation DHQuitHint
- (NSView *)hitTest:(NSPoint)point { return nil; }
@end

@interface DHQuitShortcut : NSObject
- (void)install;
@end

@implementation DHQuitShortcut {
    NSTimer *_hold;
    unsigned short _keyCode;
    DHQuitHint *_hint;
    CAShapeLayer *_ring;
}

- (void)cancelHold {
    [_hold invalidate];
    _hold = nil;
    [_ring removeAllAnimations];
    [_hint removeFromSuperview];
}

- (void)lostFocus:(NSNotification *)notification {
    [self cancelHold];
}

- (void)showHint {
    NSView *content = NSApp.keyWindow.contentView;
    if (!content) return;
    if (!_hint) {
        NSDictionary *messages = @{
            @"zh": @"按住 ⌘Q 以退出", @"ja": @"⌘Q を長押しして終了",
            @"ko": @"⌘Q를 길게 눌러 종료", @"fr": @"Maintenez ⌘Q pour quitter",
            @"es": @"Mantén ⌘Q para salir", @"pt": @"Segure ⌘Q para sair",
            @"ru": @"Удерживайте ⌘Q для выхода",
        };
        NSString *language = [NSLocale localeWithLocaleIdentifier:NSLocale.preferredLanguages.firstObject ?: @"en"].languageCode ?: @"en";
        NSTextField *label = [NSTextField labelWithString:messages[language] ?: @"Hold ⌘Q to quit"];
        label.font = [NSFont systemFontOfSize:16 weight:NSFontWeightMedium];
        [label sizeToFit];
        NSRect bounds = NSMakeRect(0, 0, NSWidth(label.frame) + 76, NSHeight(label.frame) + 28);
        _hint = [[DHQuitHint alloc] initWithFrame:bounds];
        _hint.material = NSVisualEffectMaterialHUDWindow;
        _hint.state = NSVisualEffectStateActive;
        _hint.wantsLayer = YES;
        _hint.layer.cornerRadius = 10;
        _hint.layer.masksToBounds = YES;
        _hint.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin | NSViewMinYMargin | NSViewMaxYMargin;
        _hint.accessibilityIdentifier = @"quit-shortcut-hint";
        [label setFrameOrigin:NSMakePoint(56, 14)];
        [_hint addSubview:label];
        CGMutablePathRef path = CGPathCreateMutable();
        CGPathAddArc(path, NULL, 30, NSMidY(bounds), 10, M_PI_2, -3 * M_PI_2, true);
        CAShapeLayer *track = [CAShapeLayer layer];
        _ring = [CAShapeLayer layer];
        for (CAShapeLayer *layer in @[track, _ring]) {
            layer.frame = bounds;
            layer.path = path;
            layer.fillColor = nil;
            layer.strokeColor = NSColor.whiteColor.CGColor;
            layer.lineWidth = 2.5;
            layer.lineCap = kCALineCapRound;
            [_hint.layer addSublayer:layer];
        }
        track.opacity = 0.25;
        CGPathRelease(path);
    }
    [_hint setFrameOrigin:NSMakePoint(NSMidX(content.bounds) - NSWidth(_hint.frame) / 2,
                                      NSMidY(content.bounds) - NSHeight(_hint.frame) / 2)];
    [content addSubview:_hint positioned:NSWindowAbove relativeTo:nil];
    CABasicAnimation *progress = [CABasicAnimation animationWithKeyPath:@"strokeEnd"];
    progress.fromValue = @0;
    progress.toValue = @1;
    progress.duration = holdDuration;
    progress.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionLinear];
    [_ring addAnimation:progress forKey:@"progress"];
}

- (NSEvent *)handleEvent:(NSEvent *)event {
    NSEventModifierFlags modifiers = event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagShift |
                                                            NSEventModifierFlagControl | NSEventModifierFlagOption |
                                                            NSEventModifierFlagFunction);
    if (event.type == NSEventTypeKeyUp) {
        if (_hold && event.keyCode == _keyCode) [self cancelHold];
        return event;
    }
    if (event.type == NSEventTypeFlagsChanged) {
        if (modifiers != NSEventModifierFlagCommand) [self cancelHold];
        return event;
    }
    if (modifiers != NSEventModifierFlagCommand || ![event.characters.lowercaseString isEqualToString:@"q"]) {
        [self cancelHold];
        return event;
    }
    if (NSApp.isActive && !event.isARepeat) {
        [self cancelHold];
        [self showHint];
        _keyCode = event.keyCode;
        _hold = [NSTimer scheduledTimerWithTimeInterval:holdDuration repeats:NO block:^(NSTimer *timer) {
            [self cancelHold];
            if (NSApp.isActive) [NSApp terminate:nil];
        }];
    }
    return nil;
}

- (void)install {
    [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown | NSEventMaskKeyUp | NSEventMaskFlagsChanged
                                          handler:^NSEvent *(NSEvent *event) { return [self handleEvent:event]; }];
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[NSApplicationDidResignActiveNotification, NSWindowDidResignKeyNotification,
                                      NSMenuDidBeginTrackingNotification]) {
        [center addObserver:self selector:@selector(lostFocus:) name:name object:nil];
    }
}
@end

NAPI_MODULE_INIT() {
    [[[DHQuitShortcut alloc] init] install];
    return exports;
}
