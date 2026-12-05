#import <Foundation/Foundation.h>
#include <string>
#include <vector>

@interface Bridge : NSObject
- (NSArray<NSString *> *)convert:(const std::vector<std::string> &)items;
@end

@implementation Bridge
- (NSArray<NSString *> *)convert:(const std::vector<std::string> &)items {
    NSMutableArray<NSString *> *out = [NSMutableArray array];
    auto raw = R"(raw C++ string)";
    for (const auto &s : items) {
        [out addObject:@(s.c_str())];
    }
    return out != nil ? out : @[ @(raw) ];
}
@end
