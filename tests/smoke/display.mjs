// 화면 배율과 해상도, 대비 테마, 텍스트 크기를 바꾼다. 이 PC의 설정을 바꾸므로 CI에서만 쓴다(#46).

import { powershell } from './connections.mjs';

const native = `
using System;
using System.Runtime.InteropServices;

public static class Display {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Mode {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string device;
    public short specVersion, driverVersion, size, extra;
    public int fields, x, y, orientation, fixedOutput;
    public short color, duplex, yResolution, option, collate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string form;
    public short logPixels;
    public int bits, width, height, flags, frequency, i1, i2, i3, i4, i5, i6, i7, i8;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern bool EnumDisplaySettingsW(string device, int mode, ref Mode value);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int ChangeDisplaySettingsW(ref Mode value, int flags);
  static Mode Current() {
    var mode = new Mode();
    mode.size = (short)Marshal.SizeOf(mode);
    EnumDisplaySettingsW(null, -1, ref mode);
    return mode;
  }
  public static string Resolution() {
    var mode = Current();
    return mode.width + " " + mode.height;
  }
  public static int Resize(int width, int height) {
    var mode = Current();
    mode.width = width;
    mode.height = height;
    mode.fields = 0x180000; // DM_PELSWIDTH | DM_PELSHEIGHT
    return ChangeDisplaySettingsW(ref mode, 0);
  }

  [DllImport("user32.dll")]
  static extern int GetDisplayConfigBufferSizes(int flags, out int paths, out int modes);
  [DllImport("user32.dll")]
  static extern int QueryDisplayConfig(
    int flags, ref int pathCount, byte[] paths, ref int modeCount, byte[] modes, IntPtr topology);
  [DllImport("user32.dll")]
  static extern int DisplayConfigSetDeviceInfo(byte[] packet);
  // 설정 앱이 배율을 바꿀 때 쓰는 요청(-4)이다. 문서에는 없다. 권장 배율에서 몇 단계 위인지를 넘긴다.
  public static int Scale(int step) {
    int pathCount, modeCount;
    GetDisplayConfigBufferSizes(2, out pathCount, out modeCount); // QDC_ONLY_ACTIVE_PATHS
    var paths = new byte[72 * pathCount];
    var modes = new byte[64 * modeCount];
    int failed = QueryDisplayConfig(2, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero);
    if (failed != 0) return failed;
    var packet = new byte[24];
    BitConverter.GetBytes(-4).CopyTo(packet, 0);
    BitConverter.GetBytes(packet.Length).CopyTo(packet, 4);
    Array.Copy(paths, 0, packet, 8, 12); // 첫 화면의 adapterId와 id
    BitConverter.GetBytes(step).CopyTo(packet, 20);
    return DisplayConfigSetDeviceInfo(packet);
  }

  [StructLayout(LayoutKind.Sequential)]
  struct HighContrast { public int size, flags; public IntPtr scheme; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern bool SystemParametersInfoW(int action, int size, ref HighContrast value, int flags);
  public static string Contrast() {
    var value = new HighContrast();
    value.size = Marshal.SizeOf(value);
    SystemParametersInfoW(0x42, value.size, ref value, 0); // SPI_GETHIGHCONTRAST
    return value.flags + " " + Marshal.PtrToStringUni(value.scheme);
  }
  public static int SetContrast(int flags, string scheme) {
    var value = new HighContrast();
    value.size = Marshal.SizeOf(value);
    value.flags = flags;
    value.scheme = Marshal.StringToHGlobalUni(scheme);
    // SPI_SETHIGHCONTRAST. 저장하고 다른 앱에 알린다.
    return SystemParametersInfoW(0x43, value.size, ref value, 3) ? 0 : 1;
  }
}`;

const call = (expression) =>
  powershell(`$ErrorActionPreference = 'Stop'
    Add-Type -TypeDefinition @'
${native}
'@
    [Display]::${expression}`);

function change(expression) {
  const failed = call(expression);
  if (failed !== '0') throw new Error(`Windows 설정을 바꾸지 못했습니다(${failed}): ${expression}`);
}

/** 화면 해상도 `[너비, 높이]`. */
export const readResolution = () => call('Resolution()').split(' ').map(Number);
export const setResolution = ([width, height]) => change(`Resize(${width}, ${height})`);

/** 배율을 권장 배율에서 `step`단계 올린다. 1920×1080에서는 권장이 100%이고 175%(3단계)까지 오른다. */
export const setScale = (step) => change(`Scale(${step})`);

/** 대비 테마의 설정. `setContrast`에 그대로 넘기면 되돌아간다. */
export function readContrast() {
  const [flags, ...scheme] = call('Contrast()').split(' ');
  return { flags: Number(flags), scheme: scheme.join(' ') };
}
export const setContrast = ({ flags, scheme }) => change(`SetContrast(${flags}, '${scheme}')`);

const textSizeKey = 'HKCU:\\Software\\Microsoft\\Accessibility';
/** 설정의 "텍스트 크기"(%). 바꾼 적이 없으면 빈 글이다. */
export const readTextSize = () =>
  powershell(`(Get-ItemProperty '${textSizeKey}' -ErrorAction Ignore).TextScaleFactor`);
/** 값만 쓰고 알리지 않으므로 다음에 켜는 앱부터 이 크기를 쓴다. */
export const setTextSize = (percent) =>
  powershell(
    percent
      ? `New-Item '${textSizeKey}' -ErrorAction Ignore | Out-Null
         Set-ItemProperty '${textSizeKey}' TextScaleFactor ${percent} -Type DWord`
      : // 없는 값을 지우면 `-ErrorAction Ignore`여도 PowerShell이 1로 끝난다. 있을 때만 지운다(#176).
        `if ($null -ne (Get-ItemProperty '${textSizeKey}' -ErrorAction Ignore).TextScaleFactor) {
           Remove-ItemProperty '${textSizeKey}' TextScaleFactor -ErrorAction Stop
         }`,
  );
