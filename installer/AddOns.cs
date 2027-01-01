using System;
using System.IO;

namespace PerfSuite.Setup
{
    // The game without anything of ours in its drawing. ReShade stands between the game and Direct3D even with every feature off, and only
    // a missing dxgi.dll changes that. It waits next to its place under another name.
    static class AddOns
    {
        const string Off = "dxgi.dll.off";
        public static bool Resting(Game g) => !File.Exists(g.In("dxgi.dll")) && Game.IsReShade(g.In(Off));
        public static string File_(Game g) => g.In(Resting(g) ? Off : "dxgi.dll");

        public static void Rest(Game g, bool rest)
        {
            string on = g.In("dxgi.dll"), off = g.In(Off);
            if (rest == Resting(g)) return;
            if (rest)
            {
                if (!Game.IsReShade(on)) throw new Exception("There are no add-ons to switch off.");
                if (File.Exists(off)) File.Delete(off);   // an older one of ours: nothing else has that name
                File.Move(on, off);
            }
            else File.Move(off, on);
        }
    }
}
