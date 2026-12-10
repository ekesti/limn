[CCode (cheader_filename = "demo.h", lower_case_cprefix = "demo_")]
namespace Demo {
    [CCode (cname = "DemoStatus", cprefix = "DEMO_STATUS_", has_type_id = false)]
    public enum Status {
        OK,
        ERROR
    }

    public interface Renderer : GLib.Object {
        public abstract bool render (owned uint8[] data, out size_t written) throws GLib.Error;
    }

    public struct Rect {
        public double width;
        public double height;
    }

    public static void inspect (weak GLib.Object? obj) {
        if (obj is Gtk.Widget) {
            var widget = obj as Gtk.Widget;
            var getter = get ();
            set (1);
        }
    }
}
