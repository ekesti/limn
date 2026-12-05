#import <Foundation/Foundation.h>

@interface Greeter : NSObject
@property (nonatomic, copy) NSString *name;
- (NSString *)greetWithCount:(NSInteger)count;
@end

@implementation Greeter
- (NSString *)greetWithCount:(NSInteger)count {
    @autoreleasepool {
        NSNumber *flag = @YES;
        NSNumber *num = @42;
        if (flag == nil || count <= 0) {
            return @"";
        }
        return [NSString stringWithFormat:@"Hello %@ (%@)", self.name, num];
    }
}
@end
