Option Explicit

Dim shell, fileSystem, root, executable
Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")

root = fileSystem.GetParentFolderName(WScript.ScriptFullName)
executable = root & "\target\release-1.5.1\release\group-control-studio.exe"

If fileSystem.FileExists(executable) Then
    shell.CurrentDirectory = root
    shell.Run Chr(34) & executable & Chr(34), 0, False
Else
    shell.Popup "未找到 GroupControl Studio，请先完成 Tauri release 构建。", 0, "GroupControl Studio", 48
End If
