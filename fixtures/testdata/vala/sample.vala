using Gtk;

namespace Demo.App {
    public errordomain AppError {
        FAILED,
        NOT_FOUND
    }

    public delegate void StatusCallback (string status);

    [GtkTemplate (ui = "/org/example/window.ui")]
    public class AppWindow : Gtk.ApplicationWindow {
        [GtkChild]
        private unowned Gtk.Label title_label;

        public string heading { get; set; default = "Demo"; }
        public int count {
            get { return _count; }
            private set { _count = value; }
        }
        private int _count = 0;

        public signal void ready (string msg);

        construct {
            title_label.label = heading;
        }

        public async void greet (string name) throws GLib.Error
            requires (name.length > 0)
            ensures (count >= 0)
        {
            var text = @"Hello, $name ($(name.length)) $$";
            var raw = """
                verbatim \n text
                """;
            var items = new GenericArray<string> ();
            items.add (text);
            ready (text);
            yield;
        }
    }

#if USE_GTK4
    public static int main (string[] args) {
        var win = new AppWindow ();
        var @class = 'A';
        var value = win.heading ?? "fallback";
        return 0;
    }
#endif
}
