#ifndef ProductBuild
  #error Build with windows\package.ps1
#endif
#define RegistryPath "Software\ParallelOpen\Desktop"
#define HomeURL "https://github.com/sasa233333a/Parallel"

[Setup]
AppId=ParallelOpen.Windows
AppName=Parallel Open
AppVersion={#ProductBuild}
AppVerName=Parallel Open {#ProductBuild}
AppPublisher=Parallel
AppPublisherURL={#HomeURL}
AppUpdatesURL={#HomeURL}/releases/latest
AppMutex=Local\ParallelOpen.Windows.Running
SetupMutex=Local\ParallelOpen.Windows.Setup
DefaultDirName={localappdata}\Programs\ParallelOpen
PrivilegesRequired=lowest
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DisableDirPage=yes
DisableProgramGroupPage=yes
AllowNoIcons=yes
DisableWelcomePage=yes
DisableReadyPage=yes
DisableStartupPrompt=yes
ShowLanguageDialog=no
WizardStyle=modern dynamic
WizardSmallImageFile={#Artwork}\header.png
SetupIconFile={#Artwork}\Parallel.ico
UninstallDisplayIcon={app}\Parallel.exe
VersionInfoVersion={#ProductBuild}.0
VersionInfoProductVersion={#ProductBuild}.0
VersionInfoProductTextVersion={#ProductBuild}
VersionInfoProductName=Parallel
VersionInfoDescription=Parallel Setup
OutputBaseFilename=Parallel-Setup-x64
Compression=lzma2
SolidCompression=yes
CloseApplications=no
RestartApplications=no
UsePreviousTasks=yes

[Languages]
Name: "zh"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
WizardSelectTasks=安装 Parallel Open
SelectTasksDesc=安装到当前 Windows 账户，无需管理员权限。
SelectTasksLabel2=选择安装选项
FinishedHeadingLabel=Parallel 已安装
FinishedLabel=关闭窗口后 Parallel 会留在系统托盘。单击图标计时，双击打开日历，右键可退出。

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; Flags: unchecked
Name: "autoupdate"; Description: "从 GitHub 自动下载更新，退出时安装"; Check: FirstInstall; Flags: unchecked

[Files]
Source: "{#AppBinary}"; DestDir: "{app}"; DestName: "Parallel.exe"; Flags: ignoreversion

[Registry]
Root: HKCU; Subkey: "{#RegistryPath}"; ValueType: string; ValueName: "Executable"; ValueData: "{app}\Parallel.exe"; Flags: uninsdeletevalue uninsdeletekeyifempty
Root: HKCU; Subkey: "{#RegistryPath}"; ValueType: dword; ValueName: "Automatic"; ValueData: "{code:InitialAutomatic}"; Flags: createvalueifdoesntexist uninsdeletevalue
Root: HKCU; Subkey: "{#RegistryPath}"; ValueName: "LastCheck"; Flags: uninsdeletevalue

[Icons]
Name: "{userprograms}\Parallel Open"; Filename: "{app}\Parallel.exe"; AppUserModelID: "ParallelOpen.Calendar.Desktop"; Check: CreateLinks
Name: "{userdesktop}\Parallel Open"; Filename: "{app}\Parallel.exe"; Tasks: desktopicon; AppUserModelID: "ParallelOpen.Calendar.Desktop"; Check: CreateLinks

[Run]
Filename: "{app}\Parallel.exe"; Description: "打开 Parallel"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Parallel.exe"; WorkingDir: "{app}"; Flags: nowait skipifnotsilent; Check: ReopenAfterUpdate

[UninstallDelete]
Type: files; Name: "{app}\Updates\Parallel-Setup-x64.exe"
Type: files; Name: "{app}\Updates\Parallel-Setup-x64.exe.partial"
Type: files; Name: "{app}\Updates\Parallel.update"
Type: files; Name: "{app}\Updates\Parallel.update.partial"
Type: dirifempty; Name: "{app}\Updates"

[Code]
function OpenProcess(Access: LongWord; Inherit: Boolean; ProcessId: LongWord): THandle;
  external 'OpenProcess@kernel32.dll stdcall';
function WaitForSingleObject(Handle: THandle; Timeout: LongWord): LongWord;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

function CreateLinks: Boolean;
var
  I: Integer;
begin
  { Inno's /NOICONS does not cover an explicit userprograms path.
    Background updates must also respect shortcuts removed by the user. }
  Result := ExpandConstant('{param:PARENT|}') = '';
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/NOICONS') = 0 then Result := False;
end;

function FirstInstall: Boolean;
begin
  Result := not RegValueExists(HKCU, '{#RegistryPath}', 'Automatic');
end;

function ReopenAfterUpdate: Boolean;
begin
  Result := (ExpandConstant('{param:REOPEN|0}') = '1') and
            (StrToIntDef(ExpandConstant('{param:PARENT|0}'), 0) > 0);
end;

function InitialAutomatic(Param: String): String;
begin
  if WizardIsTaskSelected('autoupdate') then Result := '1' else Result := '0';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ParentId: Integer;
  Proc: THandle;
  Existing, Target: String;
  OldVersion, NewVersion: Int64;
begin
  Result := '';
  Target := ExpandConstant('{app}\Parallel.exe');
  ParentId := StrToIntDef(ExpandConstant('{param:PARENT|0}'), 0);
  if ParentId > 0 then begin
    // Automatic updates can only replace a registered install after it exits.
    Proc := OpenProcess($00100000, False, ParentId);
    if Proc <> 0 then begin
      try
        if WaitForSingleObject(Proc, 30000) <> 0 then begin
          Result := '请先退出 Parallel。';
          exit;
        end;
      finally
        CloseHandle(Proc);
      end;
    end;
    if not RegQueryStringValue(HKCU, '{#RegistryPath}', 'Executable', Existing) or
       (CompareText(Existing, Target) <> 0) or not FileExists(Target) then begin
      Result := '找不到原有的 Parallel 安装。';
      exit;
    end;
  end;
  if GetPackedVersion(Target, OldVersion) and StrToVersion('{#ProductBuild}.0', NewVersion) then
    if ComparePackedVersion(OldVersion, NewVersion) > 0 then
      Result := '本机已安装更高版本的 Parallel。';
end;
