# 08: Human-readable investigation timestamps

**What to build:** Show the original timestamp, IST and UTC together in recognized tool arguments and results. Show how long each investigation window covers.

**Blocked by:** 02d and 06

**Status:** done

- [x] Use documented tool fields and units. Separate requested spans from recorded result windows and calendar dates from instants. Preserve the exact permitted wire text.
- [x] Test fictional mixed time zones, day boundaries, invalid ranges, malformed values and date-like IDs. No derived details before explicit submission or for withheld content.
