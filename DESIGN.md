# Crownfall Chess Design Direction

Reading this as: Interactive 3D web chess game for casual and club chess players, in a carved-stone and brushed-brass tabletop salon style, dial ENERGY 2 / RHYTHM 2 / MOTION 3.

## Dials & Identity
- **ENERGY 2 (Balanced)**: The 3D sculpted board is the quiet hero; UI chrome stays restrained so every capture burst, light beam, and check aura commands attention.
- **RHYTHM 2 (Consistent with intentional breaks)**: Clean architectural HUD rails frame the 3D stage, broken deliberately by full-bleed menu presentation and elevated modal overlays.
- **MOTION 3 (Choreographed)**: Physical piece arcs, 45ms capture hit-stop, directional camera micro-shake, castling energy trail, promotion beam, en passant slice, and checkmate shatter. All motion scales via the Effects Intensity slider (0 to 100%) and pauses or simplifies under `prefers-reduced-motion: reduce` or the in-app Reduce Motion toggle. Idle board orbit includes an explicit Pause/Resume control.
- **Identity Motif**: Chamfered stone edges (4px to 8px structural radius, never uniform pill shapes), tabular algebraic clocks, and thin brass/bronze framing rules echoing an inlaid tournament chess table.

## One-Line Reasons (R-31)
- **Color**: Dark Obsidian & Gold is default because low-luminance slate frames the lit 3D board and selective bloom without eye fatigue during long games; Nordic Marble provides a full high-contrast daylight alternative; Cyber Neon delivers the requested high-contrast carbon/cyan aesthetic.
- **Typography**: Classical serif display (`Palatino Linotype`, `Book Antiqua`, Georgia) anchors the tournament chess identity; clean humanist sans (`Plus Jakarta Sans`, `Segoe UI`, system-ui) keeps dense controls readable; monospace (`IBM Plex Mono`, ui-monospace) with `tabular-nums` stops clocks and algebraic move columns from jittering.
- **Glassmorphism (R-10 dose cap)**: Limited strictly to 2 floating overlay surfaces (Main Menu card and active modal dialogs) so the live 3D board breathes behind them; HUD panels stay solid matte stone for maximum legibility and zero GPU overdraw.
- **Glow (R-13 dose cap)**: Reserved for at most 2 live focus signals (active turn clock edge and crimson check alert) plus 3D in-scene selective bloom on High/Ultra presets.
- **Icons (R-04)**: Custom minimalist geometric SVG icons (chess pieces, undo arc, hint compass, board flip, camera angle, audio wave, pause/settings) drawn with uniform 1.75px strokes and paired with visible labels or `aria-label`.

## Verified WCAG AA Tokens (Checked via contrast-check.py)
- **Obsidian & Gold**: Canvas `#0D0F12`, Surface `#161920`, Control `#1F242E`, Primary text `#F4EFE6` (15.36:1), Muted text `#B4B0A8` (8.14:1), Accent `#D4A853` (7.98:1), Accent ink `#110E08` (8.74:1), Danger `#F06A6A` (5.84:1), Border `#636B7E` (3.30:1), Focus ring `#F2C974` (11.21:1).
- **Nordic Marble**: Canvas `#F3F1EC`, Surface `#FFFFFF`, Control `#E6E2D8`, Primary text `#181A1F` (17.41:1), Muted text `#4E535E` (7.71:1), Accent `#8A5A19` (5.90:1), Accent ink `#FFFFFF` (5.90:1), Danger `#B91C1C` (6.47:1), Border `#6E737D` (4.76:1), Focus ring `#1D4ED8` (6.70:1).
- **Royal Walnut**: Canvas `#120E0B`, Surface `#1B1511`, Control `#261E18`, Primary text `#F6EFE4` (15.82:1), Muted text `#BFB3A3` (8.77:1), Accent `#DBA952` (8.44:1), Accent ink `#161009` (8.82:1), Danger `#F27474` (6.48:1), Border `#756556` (3.23:1), Focus ring `#F2C974` (11.52:1).
- **Cyber Neon**: Canvas `#090B10`, Surface `#121620`, Control `#1B2232`, Primary text `#EEF6FF` (16.59:1), Muted text `#A4B5CC` (8.66:1), Accent `#22D3EE` (10.01:1), Accent ink `#06131A` (10.41:1), Danger `#FB7185` (6.72:1), Border `#586D8E` (3.44:1), Focus ring `#38BDF8` (8.44:1).

## Three-State Responsive Layout (R-03)
- **Desktop (>= 1080px)**: Left full-height 3D stage + right 340px solid HUD rail (opponent card, move history, player card, action bar, keyboard move input).
- **Tablet (680px to 1079px)**: Top compact player bar + large central 3D stage + structured bottom control deck with collapsible move history sheet.
- **Mobile (< 680px)**: Compact opponent strip, square-dominant 3D stage, player strip, thumb-reachable 44px action strip, and slide-up Move History drawer with Escape/close support. Zero horizontal overflow down to 320px.
