using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace PerfSuite.Setup
{
    // A number as it stands in the file, so copying a part changes nothing in it.
    struct JNum
    {
        public readonly string Raw;
        public readonly double Value;
        public JNum(string raw) { Raw = raw; double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out Value); }
        public JNum(double value) { Value = Math.Round(value, 7); Raw = Value.ToString("0.#######", CultureInfo.InvariantCulture); }
    }

    // A block with its keys in the order of the file.
    class JMap
    {
        public readonly List<KeyValuePair<string, object>> Items = new List<KeyValuePair<string, object>>();
        int Index(string key) => Items.FindIndex(x => x.Key == key);
        public object this[string key]
        {
            get { var i = Index(key); return i < 0 ? null : Items[i].Value; }
            set { var i = Index(key); var x = new KeyValuePair<string, object>(key, value); if (i < 0) Items.Add(x); else Items[i] = x; }
        }
        public bool Has(string key) => Index(key) >= 0;
        public void Drop(Func<string, bool> which) => Items.RemoveAll(x => which(x.Key));
        public JMap Map(string key) => this[key] as JMap;
        public List<object> List(string key) => this[key] as List<object>;
        public string Str(string key) => this[key] as string;
        public double Num(string key, double other = 0) => this[key] is JNum n ? n.Value : other;
        public JMap With(string key, object value) { this[key] = value; return this; }
    }

    // JBeam, the game's format for car parts: JSON with comments, where commas may be missing.
    static class JBeam
    {
        public static JMap Parse(string text) { int i = 0; Skip(text, ref i); return Value(text, ref i) as JMap ?? throw new FormatException("Not a JBeam file"); }

        static void Skip(string s, ref int i)
        {
            for (; i < s.Length; i++)
            {
                var c = s[i];
                if (c == '/' && i + 1 < s.Length && s[i + 1] == '/') { while (i < s.Length && s[i] != '\n') i++; }
                else if (c == '/' && i + 1 < s.Length && s[i + 1] == '*') { var end = s.IndexOf("*/", i + 2, StringComparison.Ordinal); i = end < 0 ? s.Length : end + 1; }
                else if (c != ',' && c != '\uFEFF' && !char.IsWhiteSpace(c)) return;
            }
        }

        static object Value(string s, ref int i)
        {
            if (i >= s.Length) throw new FormatException("The file ends too early");
            var c = s[i];
            if (c == '{')
            {
                var m = new JMap();
                for (i++; ;)
                {
                    Skip(s, ref i);
                    if (i >= s.Length) throw new FormatException("A { without a }");
                    if (s[i] == '}') { i++; return m; }
                    if (!(Value(s, ref i) is string key)) throw new FormatException("A name was expected at " + i);
                    Skip(s, ref i);
                    if (i >= s.Length || s[i] != ':') throw new FormatException("A : was expected at " + i);
                    i++;
                    Skip(s, ref i);
                    m[key] = Value(s, ref i);
                }
            }
            if (c == '[')
            {
                var l = new List<object>();
                for (i++; ;)
                {
                    Skip(s, ref i);
                    if (i >= s.Length) throw new FormatException("A [ without a ]");
                    if (s[i] == ']') { i++; return l; }
                    l.Add(Value(s, ref i));
                }
            }
            if (c == '"')
            {
                // Escapes stay as they are; they are written back the same way.
                int from = ++i;
                while (i < s.Length && s[i] != '"') i += s[i] == '\\' ? 2 : 1;
                if (i >= s.Length) throw new FormatException("A text without an end");
                return s.Substring(from, i++ - from);
            }
            int at = i;
            while (i < s.Length && (char.IsLetterOrDigit(s[i]) || "+-.".IndexOf(s[i]) >= 0)) i++;
            var word = s.Substring(at, i - at);
            if (word == "true") return true;
            if (word == "false") return false;
            if (word == "null") return null;
            if (word.Length > 0 && double.TryParse(word, NumberStyles.Float, CultureInfo.InvariantCulture, out _)) return new JNum(word.TrimStart('+'));
            throw new FormatException("Not understood at " + at + ": " + s.Substring(at, Math.Min(20, s.Length - at)));
        }

        // Written as plain JSON, a part's long lists with a row to a line.
        public static string Text(JMap file)
        {
            var b = new StringBuilder();
            Write(b, file, 0);
            return b.Append('\n').ToString();
        }

        static void Write(StringBuilder b, object o, int depth)
        {
            void Line(int d) { if (d <= 4) { b.Append('\n').Append(' ', d); } }
            switch (o)
            {
                case null: b.Append("null"); break;
                case bool t: b.Append(t ? "true" : "false"); break;
                case string s: b.Append('"').Append(s).Append('"'); break;
                case JNum n: b.Append(n.Raw.StartsWith(".") ? "0" + n.Raw : n.Raw.StartsWith("-.") ? "-0" + n.Raw.Substring(1) : n.Raw.EndsWith(".") ? n.Raw + "0" : n.Raw); break;
                case int i: b.Append(i.ToString(CultureInfo.InvariantCulture)); break;
                case double d: b.Append(new JNum(d).Raw); break;
                case JMap m:
                    b.Append('{');
                    for (int i = 0; i < m.Items.Count; i++) { if (i > 0) b.Append(','); if (depth < 3) Line(depth + 1); b.Append('"').Append(m.Items[i].Key).Append("\":"); Write(b, m.Items[i].Value, depth + 1); }
                    b.Append('}'); break;
                case List<object> l:
                    b.Append('[');
                    for (int i = 0; i < l.Count; i++) { if (i > 0) b.Append(','); if (depth < 3) Line(depth + 1); Write(b, l[i], depth + 1); }
                    b.Append(']'); break;
                default: throw new ArgumentException(o.GetType().Name);
            }
        }

        public static object Copy(object o) =>
            o is JMap m ? m.Items.Aggregate(new JMap(), (r, x) => { r.Items.Add(new KeyValuePair<string, object>(x.Key, Copy(x.Value))); return r; })
            : o is List<object> l ? (object)l.Select(Copy).ToList() : o;
        public static JMap Copy(JMap m) => (JMap)Copy((object)m);
        public static List<object> Row(params object[] what) => what.ToList();
        // Every text in a part, keys too.
        public static IEnumerable<string> Texts(object o) =>
            o is JMap m ? m.Items.SelectMany(x => new[] { x.Key }.Concat(Texts(x.Value))) : o is List<object> l ? l.SelectMany(Texts) : o is string s ? new[] { s } : Enumerable.Empty<string>();
    }
}
