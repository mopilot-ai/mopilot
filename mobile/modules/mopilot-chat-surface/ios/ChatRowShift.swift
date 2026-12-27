// How far the chat list's rows moved with a change of its content: pure arithmetic, tested on the Mac next to ChatScroll.
import CoreGraphics

/// Tells what changed above the rows in sight from what changed below them, by where the rows stood in the content before and stand after.
enum ChatRowShift {
  struct Row: Equatable {
    var id: Int
    var top: CGFloat
    var bottom: CGFloat
  }

  /// How far the first row in sight moved, of the rows that are there before and after; with none of those in sight left, the nearest one above them. 0 when none is known.
  static func by(from before: [Row], to after: [Row], sight: CGFloat) -> CGFloat {
    let tops = Dictionary(after.map { ($0.id, $0.top) }, uniquingKeysWith: { first, _ in first })
    var above: CGFloat = 0
    for row in before {
      guard let top = tops[row.id] else { continue }
      if row.bottom > sight { return top - row.top }
      above = top - row.top
    }
    return above
  }

  /// The most a running reply grows by in one step while what stands under it is held where it is seen: a line or two, or a step. Something taller pushes it down and
  /// the page brings it back, or it would lie over the new words.
  static let smallGrowth: CGFloat = 64

  /// The rows under what grew: the last ones of the list, as tall as before and further down by just as much. None when the last row is what grew.
  static func under(from before: [Row], to after: [Row], grew: CGFloat) -> [Int] {
    guard grew > 0, grew <= smallGrowth else { return [] }
    let was = Dictionary(before.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    var ids: [Int] = []
    for row in after.reversed() {
      guard let old = was[row.id], abs(row.top - old.top - grew) < 0.5, abs(row.bottom - old.bottom - grew) < 0.5 else { break }
      ids.append(row.id)
    }
    return ids
  }
}
