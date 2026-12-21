#import <AppKit/AppKit.h>
#include <node_api.h>
#include <string.h>

static napi_value sendQuitKey(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value argument;
    char action[32];
    napi_get_cb_info(env, info, &count, &argument, NULL, NULL);
    napi_get_value_string_utf8(env, argument, action, sizeof(action), NULL);

    if (strcmp(action, "isFocused") == 0) {
        napi_value result;
        napi_get_boolean(env, NSApp.isActive && NSApp.keyWindow != nil, &result);
        return result;
    }
    if (strcmp(action, "hintVisible") == 0) {
        BOOL visible = NO;
        for (NSView *view in NSApp.keyWindow.contentView.subviews) {
            if ([view.accessibilityIdentifier isEqualToString:@"quit-shortcut-hint"]) visible = YES;
        }
        napi_value result;
        napi_get_boolean(env, visible, &result);
        return result;
    }
    BOOL releaseCommand = strcmp(action, "releaseCommand") == 0;
    NSEventType type = NSEventTypeKeyDown;
    if (releaseCommand) type = NSEventTypeFlagsChanged;
    if (strcmp(action, "releaseQ") == 0) type = NSEventTypeKeyUp;
    NSEvent *event = [NSEvent keyEventWithType:type
                                      location:NSZeroPoint
                                 modifierFlags:releaseCommand ? 0 : NSEventModifierFlagCommand
                                     timestamp:NSProcessInfo.processInfo.systemUptime
                                  windowNumber:NSApp.keyWindow.windowNumber
                                       context:nil
                                    characters:releaseCommand ? @"" : @"q"
                   charactersIgnoringModifiers:releaseCommand ? @"" : @"q"
                                     isARepeat:strcmp(action, "repeat") == 0
                                       keyCode:releaseCommand ? 55 : 12];
    [NSApp postEvent:event atStart:NO];
    return NULL;
}

NAPI_MODULE_INIT() {
    napi_value send;
    napi_create_function(env, "sendQuitKey", NAPI_AUTO_LENGTH, sendQuitKey, NULL, &send);
    return send;
}
