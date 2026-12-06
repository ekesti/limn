; ModuleID = 'demo.c'
/* Block comment in LLVM IR
   spanning multiple lines */
source_filename = "demo.c"
target datalayout = "e-m:e-p270:32:32-p271:32:32-i64:64-f80:128-n8:16:32:64-S128"
target triple = "x86_64-unknown-linux-gnu"

%struct.Node = type { i32, ptr, double }
%opaque.Handle = type opaque

@.str = private unnamed_addr constant [13 x i8] c"sum = %d\0A\00", align 1
@.multi = private constant [7 x i8] c"ab
cd\00" ; trailing comment after multiline string
@g_counter = dso_local global i64 0, align 8

declare i32 @printf(ptr noundef, ...) #1
declare void @llvm.memcpy.p0.p0.i64(ptr noalias nocapture writeonly, ptr noalias nocapture readonly, i64, i1 immarg) #2

define dso_local i32 @sum_array(ptr noundef readonly %arr, i32 noundef %n) local_unnamed_addr #0 !dbg !4 {
entry:
  %cmp0 = icmp sgt i32 %n, 0
  br i1 %cmp0, label %loop.header, label %exit

loop.header:                                      ; preds = %entry, %loop.body
  %i = phi i32 [ 0, %entry ], [ %next, %loop.body ]
  %acc = phi i32 [ 0, %entry ], [ %acc.next, %loop.body ]
  %idx = sext i32 %i to i64
  %elem.ptr = getelementptr inbounds i32, ptr %arr, i64 %idx
  %val = load i32, ptr %elem.ptr, align 4
  %acc.next = add nsw i32 %acc, %val
  %next = add nuw nsw i32 %i, 1
  %done = icmp eq i32 %next, %n
  br i1 %done, label %exit, label %loop.header

exit:                                             ; preds = %loop.header, %entry
  %res = phi i32 [ 0, %entry ], [ %acc.next, %loop.header ]
  %fp = fadd fast double 0x3FF0000000000000, 1.5e+01
  %old = atomicrmw add ptr @g_counter, i64 1 seq_cst, align 8
  %printed = tail call i32 (ptr, ...) @printf(ptr noundef @.str, i32 noundef %res)
  ret i32 %res
}

attributes #0 = { nounwind readonly willreturn "target-cpu"="x86-64" }
attributes #1 = { nounwind }
attributes #2 = { nocallback nofree nounwind willreturn }

!llvm.module.flags = !{!0, !1}
!0 = !{i32 7, !"Dwarf Version", !"x\00", i32 5}
!1 = !DIFile(filename: "demo.c", directory: "/src")
!4 = distinct !DISubprogram(name: "sum_array", file: !1, line: 10)
