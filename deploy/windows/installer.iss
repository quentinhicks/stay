; The Windows installer (Inno Setup 6). For one person, with no administrator
; password: it installs under their own account. Built by
; .github/workflows/windows-app.yml with /DVersion=x.y.z.
;
; It holds no address, key or data: the app asks for its link at the first start.

#ifndef Version
  #define Version "0.0.0"
#endif
#define Name "STAY"

[Setup]
AppId={{5B0E6C0B-3C55-4C39-9C0B-6B0F6E0D9A71}
AppName={#Name}
AppVersion={#Version}
AppVerName={#Name}
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\STAYApp
DefaultGroupName={#Name}
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
AppMutex=STAYApp
OutputDir=..\..\dist
OutputBaseFilename=STAYSetup
SetupIconFile=..\..\assets\icon.ico
UninstallDisplayIcon={app}\STAY.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: startup; Description: "Open it when I sign in to Windows"; Flags: unchecked

[InstallDelete]
; An update leaves none of the last version's files behind.
Type: filesandordirs; Name: "{app}\_internal"
; The windows' code the app fetched itself (window_code.py): it starts from this
; version, and fetches again.
Type: filesandordirs; Name: "{localappdata}\STAY\code"

[Files]
Source: "..\..\dist\STAY\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autodesktop}\{#Name}"; Filename: "{app}\STAY.exe"
Name: "{group}\{#Name}"; Filename: "{app}\STAY.exe"
Name: "{group}\Change server"; Filename: "{app}\STAY.exe"; Parameters: "--server"
Name: "{userstartup}\{#Name}"; Filename: "{app}\STAY.exe"; Tasks: startup

[Run]
Filename: "{app}\STAY.exe"; Description: "Open {#Name}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; This computer's sign-in, key and address (desktop.py HOME). Nothing written in
; the app is here: that is on the server.
Type: filesandordirs; Name: "{localappdata}\STAY"

[Code]
// The app's windows are Microsoft's WebView2, which Windows 11 always has and an
// old Windows 10 may not. Microsoft's own small installer adds it when missing.
function HasWebView2: Boolean;
var
  V: String;
  Key: String;
begin
  Key := 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := (RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\' + Key, 'pv', V)
             or RegQueryStringValue(HKCU, 'Software\' + Key, 'pv', V))
            and (V <> '') and (V <> '0.0.0.0');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if HasWebView2 then
    exit;
  try
    DownloadTemporaryFile('https://go.microsoft.com/fwlink/p/?LinkId=2124703', 'webview2.exe', '', nil);
    Exec(ExpandConstant('{tmp}\webview2.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, Code);
  except
    Log(GetExceptionMessage);
  end;
  if not HasWebView2 then
    Result := 'Microsoft WebView2, which shows the app''s windows, could not be installed. '
      + 'Check the internet connection and run this again.';
end;
