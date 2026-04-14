Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
command = "cmd.exe /c cd /d """ & scriptDir & """ && call start.bat"

shell.Run command, 1, False
