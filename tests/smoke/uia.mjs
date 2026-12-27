// 앱 창의 UI Automation 트리를 읽는다. 화면 읽기 프로그램이 받는 것과 같은 이름과 역할이다(#46).

import { powershell } from './connections.mjs';

// .NET의 옛 UIAutomationClient에는 AriaRole이 없어 COM을 직접 부른다. 쓰지 않는 메서드는 자리만 맞춘다.
// 순서와 번호는 Windows SDK의 UIAutomationClient.h에 있다.
const reader = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Moon {
  [ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IUIAutomation {
    void _0(); void _1(); void _2(); void _3(); void _4(); void _5(); void _6();
    IElement ElementFromHandleBuildCache(IntPtr window, ICacheRequest request);
    void _8(); void _9(); void _10(); void _11(); void _12(); void _13(); void _14();
    [return: MarshalAs(UnmanagedType.IUnknown)] object ControlViewCondition();
    void _16();
    ICacheRequest CreateCacheRequest();
  }
  [ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICacheRequest {
    void AddProperty(int property);
    void _1(); void _2(); void _3();
    void SetTreeScope(int scope);
    void _5();
    void SetTreeFilter([MarshalAs(UnmanagedType.IUnknown)] object condition);
  }
  [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IElement {
    void _0(); void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8(); void _9();
    [return: MarshalAs(UnmanagedType.Struct)] object CachedValue(int property, bool ignoreDefault);
    void _11(); void _12(); void _13(); void _14(); void _15();
    IElementArray CachedChildren();
  }
  [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IElementArray {
    int Length();
    IElement Get(int index);
  }
  [ComImport, Guid("ff48dba4-60ef-4201-aa87-54103eef594e")] class CUIAutomation { }

  public static class Uia {
    static readonly Dictionary<string, int> Properties = new Dictionary<string, int> {
      {"role", 30101}, {"name", 30005}, {"focused", 30008}, {"value", 30045}, {"expanded", 30070},
      {"selected", 30079}, {"toggled", 30086}, {"position", 30152}, {"size", 30153},
    };
    static Dictionary<string, object> Read(IElement element) {
      var node = new Dictionary<string, object>();
      foreach (var each in Properties) {
        var value = element.CachedValue(each.Value, true);
        if (value != null && (value is string || value.GetType().IsPrimitive)) node[each.Key] = value;
      }
      var children = new List<object>();
      IElementArray array = null;
      try { array = element.CachedChildren(); } catch (NullReferenceException) { }
      for (int i = 0; array != null && i < array.Length(); i++) children.Add(Read(array.Get(i)));
      if (children.Count > 0) node["children"] = children;
      return node;
    }
    public static object Tree(IntPtr window) {
      var automation = (IUIAutomation)new CUIAutomation();
      var request = automation.CreateCacheRequest();
      foreach (var each in Properties) request.AddProperty(each.Value);
      request.SetTreeScope(7); // 자신, 자식, 자손
      request.SetTreeFilter(automation.ControlViewCondition());
      return Read(automation.ElementFromHandleBuildCache(window, request));
    }
  }
}`;

/**
 * 앱 화면의 요소를 읽는 순서대로 돌려준다. `role`은 HTML과 ARIA의 역할이고 `name`은 읽히는 이름이다.
 * 창틀과 웹뷰의 겉은 뺀다. 처음 읽을 때 웹뷰가 접근성 정보를 만들기 시작하므로 비어 있을 수 있다.
 */
export function readElements() {
  const out = powershell(`
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    Add-Type -TypeDefinition @'
${reader}
'@
    Add-Type -AssemblyName System.Web.Extensions
    $json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $json.MaxJsonLength = [int]::MaxValue
    $json.RecursionLimit = 1000
    $json.Serialize([Moon.Uia]::Tree((Get-Process moon-page).MainWindowHandle))`);
  const flat = ({ children = [], ...element }) => [element, ...children.flatMap(flat)];
  const documents = ({ role, children = [] }) =>
    role === 'document' ? children : children.flatMap(documents);
  return documents(JSON.parse(out)).flatMap(flat);
}
