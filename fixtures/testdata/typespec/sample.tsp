// TypeSpec REST API definition
import "@typespec/http";
import "@typespec/rest";

using TypeSpec.Http;

/* Service namespace and models */
@service(#{ title: "Widget Service" })
@server("https://api.example.com", "Production endpoint")
namespace WidgetService;

scalar WidgetId extends string;

alias PageResult<T> = {
  items: Array<T>;
  nextToken?: string;
  total: int32;
};

enum WidgetStatus {
  Active: "active",
  Archived: "archived",
}

model Widget {
  @key
  id: WidgetId;
  name: string;
  weight?: float64;
  tags: Record<string>;
  createdAt: utcDateTime;
  status: WidgetStatus;
  active: boolean;
}

union WidgetError {
  notFound: {
    code: int32;
    message: string;
  };
  unauthorized: void;
}

@route("/widgets")
interface Widgets {
  @get
  op list(@query limit?: safeint): PageResult<Widget>;

  @get
  op get(@path id: WidgetId): Widget | WidgetError;

  @post
  op create(@body body: Widget): Widget;
}

@doc("""
  Multiline doc for ${Widget.name}
  supports interpolation and escapes: \n
  """)
model Summary is Widget {
  deleted: boolean = false;
  extra: unknown = null;
}
