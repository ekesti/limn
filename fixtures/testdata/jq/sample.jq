# jq transformation pipeline sample
module { name: "report", version: "1.0.0" };
import "lib/utils" as utils;
include "lib/filters";

# Summarize active items grouped by category
def format_price($currency):
  "\($currency)\(. * 100 | round / 100 | tostring)";

def summarize:
  map(select(.active and (.price // 0) > 0))
  | group_by(.category)
  | map({
      category: .[0].category,
      count: length,
      total: (map(.price) | add | format_price("$")),
      tags: (map(.tags[]?) | unique | join(", ")),
      csv_row: ([.[0].category, (length | tostring)] | @csv),
      url: ("https://example.com/cat/" + (.[0].category | @uri)),
      encoded: (.[0].category | @base64),
      shell_arg: (.[0].category | @sh)
    })
  | sort_by(.count)
  | reverse;

# Reduce & foreach with error handling and label/break
def running_totals:
  reduce .[] as $item (
    { sum: 0, items: [] };
    .sum += ($item.amount // 0)
    | .items += [if $item.flag then .sum else empty end]
  );

def find_first_error:
  label $done
  | foreach .[] as $row (
      0;
      . + 1;
      try (
        if ($row.status | test("^err"; "i")) then
          "Row \(.): \($row.message | gsub("\\s+"; " "))", break $done
        elif $row.status == null then
          empty
        else
          empty
        end
      ) catch "failed: \(.)"
    );

# Recursive descent & entries
.. | objects | select(has("secret")) | del(.secret)
| to_entries | map(.value |= (. // "none")) | from_entries
| {
    summary: summarize,
    keys: keys,
    kind: type,
    html: ("<b>\(.title // "N/A")</b>" | @html),
    json: (@json),
    text: (@text),
    tsv: (["a", "b"] | @tsv),
    multiline: ("first line
# not a comment inside string
last line" | length),
    ok: (true or false and (null | not))
  }
