#define AppVersion "1.1.3"

[Setup]
AppId={{BC9049B2-464D-43E2-BD2D-54F9324B5A06}
AppName=Edge Switch Enterprise
AppVersion={#AppVersion}
AppPublisher=luozhang
LicenseFile=..\LICENSE
DefaultDirName={localappdata}\Programs\Edge Switch Enterprise
DefaultGroupName=Edge Switch Enterprise
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
OutputDir=..\dist\installer
OutputBaseFilename=EdgeSwitchEnterprise-Setup-{#AppVersion}
SetupIconFile=..\image\EdgeAI.ico
UninstallDisplayIcon={app}\EdgeSwitchEnterprise.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#AppVersion}
AppCopyright=Copyright (C) 2026 luozhang
AppPublisherURL=https://github.com/luozhang1024/Edge-Switch-Enterprise
AppSupportURL=https://github.com/luozhang1024/Edge-Switch-Enterprise/issues
AppUpdatesURL=https://github.com/luozhang1024/Edge-Switch-Enterprise/releases

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "..\dist\current\EdgeSwitchEnterprise-1.1.3.exe"; DestDir: "{app}"; DestName: "EdgeSwitchEnterprise.exe"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; DestName: "README.txt"; Flags: ignoreversion
Source: "..\README.en.md"; DestDir: "{app}"; DestName: "README.en.txt"; Flags: ignoreversion

Source: "..\THIRD_PARTY_NOTICES.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\image\providers\LICENSE"; DestDir: "{app}"; DestName: "LobeHub-Icons-LICENSE.txt"; Flags: ignoreversion
Source: "..\docs\licenses\AGPL-3.0-community.txt"; DestDir: "{app}\docs\licenses"; Flags: ignoreversion

[Icons]
Name: "{group}\Edge Switch Enterprise"; Filename: "{app}\EdgeSwitchEnterprise.exe"; AppUserModelID: "EdgeSwitchEnterprise.Workbench"
Name: "{group}\Uninstall Edge Switch Enterprise"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Edge Switch Enterprise"; Filename: "{app}\EdgeSwitchEnterprise.exe"; Tasks: desktopicon; AppUserModelID: "EdgeSwitchEnterprise.Workbench"

[Run]
Filename: "{app}\EdgeSwitchEnterprise.exe"; Description: "Launch Edge Switch Enterprise"; Flags: nowait postinstall skipifsilent
