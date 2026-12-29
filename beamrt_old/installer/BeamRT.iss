; BeamRT-Setup.exe: the pages around beamrt-setup.ps1, which does the work and also the uninstall (Windows' Apps list, Uninstall-BeamRT.cmd).
#ifndef Version
  #define Version "0.0.0"
#endif
[Setup]
AppId=BeamRT
AppName=BeamRT for BeamNG.drive
AppVersion={#Version}
AppPublisher=BeamRT
DefaultDirName={code:FindGame}
AppendDefaultDirName=no
DirExistsWarning=no
UsePreviousAppDir=no
DisableProgramGroupPage=yes
Uninstallable=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\out
OutputBaseFilename=BeamRT-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes

[Messages]
SelectDirLabel3=BeamRT goes into BeamNG.drive's Bin64 folder. Setup looked for it through Steam.
SelectDirBrowseLabel=Not right? Choose the game's folder, then click Next.
ReadyLabel1=Setup backs up what it replaces, and leaves the DLSS 5 mod and FrameWarp as they are.
FinishedLabelNoIcons=Setup is finished.

[Files]
Source: "..\out\payload\*"; DestDir: "{tmp}\payload"; Flags: recursesubdirs deleteafterinstall
Source: "beamrt-setup.ps1"; Flags: dontcopy

[Code]
var
  Page: TOutputMsgMemoWizardPage;
  Code: Integer;

function RunEngine(Script, Arguments, Report: String): Integer;
begin
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -ExecutionPolicy Bypass -File "' + Script + '" ' + Arguments + ' -Report "' + Report + '"', '', SW_HIDE, ewWaitUntilTerminated, Result) then Result := 99;
end;

function FindGame(Param: String): String;
var Text: AnsiString;
begin
  ExtractTemporaryFile('beamrt-setup.ps1');
  if (RunEngine(ExpandConstant('{tmp}\beamrt-setup.ps1'), '-FindGame', ExpandConstant('{tmp}\game.txt')) = 0) and LoadStringFromFile(ExpandConstant('{tmp}\game.txt'), Text) then Result := UTF8Decode(Text);
  if Result = '' then Result := 'C:\Program Files (x86)\Steam\steamapps\common\BeamNG.drive\Bin64';
end;

function Bin64(Dir: String): String;
begin
  Result := RemoveBackslashUnlessRoot(Dir);
  if (not FileExists(Result + '\BeamNG.drive.x64.exe')) and FileExists(Result + '\Bin64\BeamNG.drive.x64.exe') then Result := Result + '\Bin64';
end;

function NextButtonClick(PageId: Integer): Boolean;
begin
  Result := True;
  if PageId <> wpSelectDir then exit;
  WizardForm.DirEdit.Text := Bin64(WizardForm.DirEdit.Text);
  if not FileExists(WizardForm.DirEdit.Text + '\BeamNG.drive.x64.exe') then begin
    SuppressibleMsgBox('BeamNG.drive.x64.exe is not in this folder. Choose the BeamNG.drive folder.', mbError, MB_OK, IDOK);
    Result := False;
  end;
end;

procedure InitializeWizard;
begin
  Code := 1;
  Page := CreateOutputMsgMemoPage(wpInstalling, 'What setup did', 'Also saved in Bin64\BeamRT\install.log', '', '');
end;

procedure CurPageChanged(PageId: Integer);
begin
  if (PageId = wpFinished) and (Code <> 0) then WizardForm.FinishedLabel.Caption := 'BeamRT was not installed. The page before this one says why.';
end;

procedure CurStepChanged(Step: TSetupStep);
var Text: AnsiString;
begin
  if Step <> ssPostInstall then exit;
  Code := RunEngine(ExpandConstant('{tmp}\payload\beamrt-setup.ps1'), '-Install -Payload "' + ExpandConstant('{tmp}\payload') + '" -Bin64 "' + Bin64(ExpandConstant('{app}')) + '"', ExpandConstant('{tmp}\report.txt'));
  if LoadStringFromFile(ExpandConstant('{tmp}\report.txt'), Text) then Page.RichEditViewer.Text := UTF8Decode(Text)
  else Page.RichEditViewer.Text := 'PowerShell could not run the setup script (exit code ' + IntToStr(Code) + ').';
  Log(Page.RichEditViewer.Text);
end;

function GetCustomSetupExitCode: Integer;
begin
  Result := Code;
end;
