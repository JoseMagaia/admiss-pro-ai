from pathlib import Path

p = Path("src/lib/space/i18n.ts")
s = p.read_text()

# Remove the es dict (from "const es: Dict = {" to the "};" before MESSAGES)
import re
# Find the es dict
es_start = s.find("const es: Dict = {")
if es_start >= 0:
    # Find the matching }; after es
    brace_count = 0
    i = es_start
    while i < len(s):
        if s[i] == "{":
            brace_count += 1
        elif s[i] == "}":
            brace_count -= 1
            if brace_count == 0:
                # Check if next is ";"
                j = i + 1
                while j < len(s) and s[j].isspace():
                    j += 1
                if s[j] == ";":
                    j += 1
                es_end = j
                break
        i += 1
    else:
        es_end = es_start
    
    if es_start >= 0 and es_end > es_start:
        s = s[:es_start] + s[es_end:]
        print(f"Removed es dict ({es_start} to {es_end})")

# Update MESSAGES export
s = s.replace("export const MESSAGES: Record<Locale, Dict> = { en, pt, es };",
              "export const MESSAGES: Record<Locale, Dict> = { en, pt };")

p.write_text(s)
print("Done")
