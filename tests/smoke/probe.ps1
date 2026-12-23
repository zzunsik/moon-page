# 임시(#112): SO_RANDOMIZE_PORT를 켠 소켓으로 컴퓨터 안의 연결을 되풀이한다. 머지 전에 지운다.
param([int]$Count)
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Net; using System.Net.Sockets;
public static class Probe {
  public static string Run(int count, bool randomize) {
    var server = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
    server.Bind(new IPEndPoint(IPAddress.Loopback, 0)); server.Listen(100);
    int min = 99999, max = 0; var errors = new Dictionary<string, int>();
    for (int i = 0; i < count; i++) {
      using var s = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
      if (randomize) s.SetRawSocketOption(0xffff, 0x3005, BitConverter.GetBytes(1));
      s.LingerState = new LingerOption(true, 0);
      try {
        s.Connect(server.LocalEndPoint);
        int port = ((IPEndPoint)s.LocalEndPoint).Port;
        min = Math.Min(min, port); max = Math.Max(max, port);
        using var a = server.Accept(); a.LingerState = new LingerOption(true, 0);
      } catch (SocketException e) {
        var key = e.NativeErrorCode.ToString(); errors[key] = errors.GetValueOrDefault(key) + 1;
      }
    }
    server.Close();
    var list = string.Join(", ", System.Linq.Enumerable.Select(errors, e => e.Key + "=" + e.Value));
    return $"randomize={randomize} count={count} ports={min}..{max} errors=[{list}]";
  }
}
'@
function Range($start, $num) {
  netsh int ipv4 set dynamicport tcp start=$start num=$num | Out-Null
  if ($LASTEXITCODE) { throw 'netsh' }
  "== $start..$($start + $num - 1)"
}
[Probe]::Run($Count, $false)
[Probe]::Run($Count, $true)
Range 49152 16383; [Probe]::Run($Count, $true)
Range 65281 255; [Probe]::Run($Count / 10, $true)
Range 65280 255; [Probe]::Run($Count, $true)
