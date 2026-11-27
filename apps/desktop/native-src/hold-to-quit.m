#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>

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
}

- (void)cancelHold {
    [_hold invalidate];
    _hold = nil;
}

- (void)lostFocus:(NSNotification *)notification {
    [self cancelHold];
    [_hint removeFromSuperview];
}

- (void)showHint {
    NSView *content = NSApp.keyWindow.contentView;
    if (!content) return;
    if (!_hint) {
        NSDictionary *messages = @{
            @"zh": @"按住 ⌘Q 1 秒以退出", @"ja": @"⌘Q を1秒間長押しして終了",
            @"ko": @"⌘Q를 1초간 눌러 종료", @"fr": @"Maintenez ⌘Q 1 s pour quitter",
            @"es": @"Mantén ⌘Q durante 1 s para salir", @"pt": @"Segure ⌘Q por 1 s para sair",
            @"ru": @"Удерживайте ⌘Q 1 секунду для выхода",
        };
        NSString *language = [NSLocale localeWithLocaleIdentifier:NSLocale.preferredLanguages.firstObject ?: @"en"].languageCode ?: @"en";
        NSTextField *label = [NSTextField labelWithString:messages[language] ?: @"Hold ⌘Q for 1 second to quit"];
        label.font = [NSFont systemFontOfSize:16 weight:NSFontWeightMedium];
        [label sizeToFit];
        NSRect bounds = NSMakeRect(0, 0, NSWidth(label.frame) + 48, NSHeight(label.frame) + 28);
        _hint = [[DHQuitHint alloc] initWithFrame:bounds];
        _hint.material = NSVisualEffectMaterialHUDWindow;
        _hint.state = NSVisualEffectStateActive;
        _hint.wantsLayer = YES;
        _hint.layer.cornerRadius = 10;
        _hint.layer.masksToBounds = YES;
        _hint.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin | NSViewMinYMargin | NSViewMaxYMargin;
        _hint.accessibilityIdentifier = @"quit-shortcut-hint";
        [label setFrameOrigin:NSMakePoint(24, 14)];
        [_hint addSubview:label];
    }
    [_hint setFrameOrigin:NSMakePoint(NSMidX(content.bounds) - NSWidth(_hint.frame) / 2,
                                      NSMidY(content.bounds) - NSHeight(_hint.frame) / 2)];
    [content addSubview:_hint positioned:NSWindowAbove relativeTo:nil];
    [NSObject cancelPreviousPerformRequestsWithTarget:_hint selector:@selector(removeFromSuperview) object:nil];
    [_hint performSelector:@selector(removeFromSuperview) withObject:nil afterDelay:1.5];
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
        _hold = [NSTimer scheduledTimerWithTimeInterval:1 repeats:NO block:^(NSTimer *timer) {
            self->_hold = nil;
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
