using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

namespace PerfSuite.Setup
{
    // Reading and writing whole JSON files. Values are what .NET makes of them: dictionaries, lists, numbers, text and true or false.
    static class Json
    {
        static JavaScriptSerializer Make() => new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 200 };

        // null when it isn't valid JSON
        public static object Parse(string text) { try { return Make().DeserializeObject(text); } catch (Exception) { return null; } }
        public static Dictionary<string, object> Object(string text) => Parse(text) as Dictionary<string, object>;
        public static Dictionary<string, object> File_(string file) { try { return File.Exists(file) ? Object(File.ReadAllText(file)) : null; } catch (IOException) { return null; } }
        public static string Text(object value) => Make().Serialize(value);

        public static object Get(object o, string key) => o is Dictionary<string, object> d && d.TryGetValue(key, out var v) ? v : null;
        public static Dictionary<string, object> Sub(object o, string key) => Get(o, key) as Dictionary<string, object>;
        public static string Str(object o, string key) => Get(o, key) as string ?? "";
        public static List<object> List(object o) => o is IEnumerable e && !(o is string) ? e.Cast<object>().ToList() : new List<object>();
        public static double Num(object o, string key) { try { return Convert.ToDouble(Get(o, key) ?? 0, CultureInfo.InvariantCulture); } catch (Exception) { return 0; } }

        // Next to the target first, so nobody reads half a file and a full disk leaves the old one.
        public static void Save(string file, string text)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            var tmp = file + ".hub.tmp";
            File.WriteAllText(tmp, text, Util.Utf8);
            if (File.Exists(file)) File.Replace(tmp, file, null); else File.Move(tmp, file);
        }
    }

    // What the hub itself remembers, in the user folder.
    class HubNotes
    {
        readonly string file;
        public readonly Dictionary<string, object> All;
        public HubNotes(Game g) { file = g.InUser(@"settings\perfsuite\hub.json"); All = Json.File_(file) ?? new Dictionary<string, object>(); }
        public bool Flag(string key) => Json.Get(All, key) as bool? == true;
        public Dictionary<string, object> Part(string key) { var d = Json.Sub(All, key); if (d == null) All[key] = d = new Dictionary<string, object>(); return d; }
        public List<string> Names(string key) => Json.List(Json.Get(All, key)).OfType<string>().ToList();
        public void Save() => Json.Save(file, Json.Text(All));
    }
}
