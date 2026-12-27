import SwiftUI

/// The website's rest ruler: a track with the ready and peak windows and a marker for today.
struct RestRulerView: View {
    let ruler: RestRuler

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            bar
                .frame(height: 6)
                .padding(.vertical, 2)
            Text(ruler.line)
                .brandFont(.subheadline, weight: ruler.isUrgent ? .semibold : .regular)
                .foregroundStyle(lineStyle)
            Text(ruler.source)
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ruler.label)
        .accessibilityValue(ruler.line)
    }

    private var lineStyle: AnyShapeStyle {
        switch ruler.urgency {
        case .fading: AnyShapeStyle(Color.danger)
        case .peak: AnyShapeStyle(.accentFill)
        case nil: AnyShapeStyle(Color.inkMuted)
        }
    }

    private var bar: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 3)
                    .fill(Color("RestTrack"))
                Rectangle()
                    .fill(Color("RestReady"))
                    .frame(width: max(0, (ruler.peakEnd - ruler.readyStart) * width))
                    .offset(x: ruler.readyStart * width)
                Rectangle()
                    .fill(Color("RestPeak"))
                    .frame(width: max(2, (ruler.peakEnd - ruler.peakStart) * width))
                    .offset(x: ruler.peakStart * width)
                if ruler.isFading {
                    Rectangle()
                        .fill(Color.danger.opacity(0.25))
                        .frame(width: max(0, (1 - ruler.peakEnd) * width))
                        .offset(x: ruler.peakEnd * width)
                }
            }
            .clipShape(.rect(cornerRadius: 3))
            .overlay {
                RoundedRectangle(cornerRadius: 3)
                    .strokeBorder(Color("RestBorder"), lineWidth: 1)
            }
            .overlay(alignment: .leading) {
                marker
                    .offset(x: min(width - markerWidth, max(0, ruler.now * width - markerWidth / 2)))
            }
        }
    }

    private var markerWidth: CGFloat { ruler.isPaused ? 4 : 2 }

    private var marker: some View {
        RoundedRectangle(cornerRadius: 1)
            .fill(ruler.isPaused ? AnyShapeStyle(Color.surface) : AnyShapeStyle(Color.primary))
            .overlay {
                if ruler.isPaused {
                    RoundedRectangle(cornerRadius: 1).strokeBorder(Color.inkMuted, lineWidth: 1)
                }
            }
            .frame(width: markerWidth, height: 10)
    }
}
