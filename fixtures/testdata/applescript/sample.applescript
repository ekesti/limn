-- AppleScript automation sample
# Hash-style line comment
(* Outer block comment
   (* nested block comment *)
   still commented *)

property defaultPrefix : "Report"
global runCount

on formatLine(labelText, itemCount)
    if itemCount is equal to 0 or labelText is missing value then
        return defaultPrefix & ":" & space & "empty" & linefeed
    else
        return defaultPrefix & tab & "\"" & labelText & "\" (" & (itemCount as text) & ")"
    end if
end formatLine

set runCount to 0
set |custom items| to {"Alpha", "Beta", "Gamma"}
set summaryText to ""

try
    tell application "Finder"
        activate
        set desktopName to name of desktop
    end tell

    repeat with i from 1 to count of |custom items|
        set currentItem to item i of |custom items|
        set summaryText to summaryText & formatLine(currentItem, i) & ¬
            return
        set runCount to runCount + 1
    end repeat
on error errMsg number errNum
    if errNum ≠ -128 then
        display dialog "Failed: " & errMsg buttons {"OK"} default button 1
    end if
end try

set doneFlag to true
set emptyRef to null
set rawTag to «class utf8»
