using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

namespace PerfSuite.Setup
{
    // The hub in the Start menu, and on the desktop when the user asks for it. Both start the copy in BeamNG's user folder.
    static class Shortcuts
    {
        const string Name = "BeamNG Mods Hub.lnk";
        static string Start => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name);
        static string Desktop => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name);
        public static bool OnDesktop => !Program.Testing && File.Exists(Desktop);

        public static void AddStart(Game g) { if (!Program.Testing) Make(Start, g); }
        public static void AddDesktop(Game g) { if (!Program.Testing) Make(Desktop, g); }
        public static void Remove() { if (!Program.Testing) foreach (var f in new[] { Start, Desktop }) try { File.Delete(f); } catch (Exception) { } }

        static void Make(string file, Game g)
        {
            var type = Type.GetTypeFromProgID("WScript.Shell") ?? throw new Exception("Windows can't make shortcuts here.");
            var shell = Activator.CreateInstance(type);
            var link = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { file });
            void Set(string what, string value) => link.GetType().InvokeMember(what, BindingFlags.SetProperty, null, link, new object[] { value });
            var exe = g.InUser(Updater.Copy);
            Set("TargetPath", exe); Set("WorkingDirectory", Path.GetDirectoryName(exe)); Set("Description", "Mods, settings and updates for BeamNG.drive");
            link.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
            Marshal.FinalReleaseComObject(link); Marshal.FinalReleaseComObject(shell);
        }
    }
}
