; AutoHotkey v2 & v1 automation sample
#Requires AutoHotkey v2.0
#SingleInstance Force
#Warn All, StdOut
#Include <Utils>

/* Window helper class and hotkeys */
class WindowTracker extends Object {
    static count := 0

    __New(title := "Untitled") {
        this.title := title
        this.active := true
        WindowTracker.count += 1
    }

    Describe() {
        local info := "Title: `"%this.title%`"`nDir: " . A_ScriptDir
        return info
    }
}

global tracker := WindowTracker('Editor`tSession')
legacyPath := %A_WorkingDir% ; inline comment after whitespace

; Hotstrings
::btw::by the way
:*:em::dev@example.com

; Context-sensitive hotkeys
#HotIf WinActive("ahk_exe code.exe")
^!s:: {
    try {
        if (tracker.active and A_TickCount > 0) {
            SendInput("Saved ""now""`r`n")
        } else {
            return unset
        }
    } catch as err {
        MsgBox("Error: " . err.Message)
    }
}
#HotIf

+#Space::Run("notepad.exe")
CapsLock & j::Send("{Down}")
