import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { App } from '../App';

// Mock the WebGL 3D renderer in jsdom so UI logic and accessibility run deterministically
vi.mock('../renderer/chessScene', () => ({
  ChessSceneRenderer: class {
    applyTheme() {}
    applyQuality() {}
    configureEffects() {}
    setCameraOptions() {}
    setInteraction() {}
    syncBoard() {}
    animateMove() {}
    setSelection() {}
    setHintArrow() {}
    dispose() {}
  },
}));

describe('Crownfall Chess UI, Accessibility, and Match Flows', () => {
  it('renders main menu, switches modes, and starts a Pass & Play match with keyboard move support', () => {
    render(<App />);

    expect(screen.getByRole('heading', { name: 'Crownfall Chess' })).toBeInTheDocument();

    // Switch to Pass & Play tab
    fireEvent.click(screen.getByRole('tab', { name: 'Pass & Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Pass & Play Match' }));

    // Empty move history state is honest and actionable
    expect(
      screen.getByText(/No moves yet\. Select a piece on the board or enter a move below\./i)
    ).toBeInTheDocument();

    // Play e2e4 via accessible keyboard input
    const moveInput = screen.getByLabelText(/Enter chess move/i);
    fireEvent.change(moveInput, { target: { value: 'e2e4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    // Algebraic notation e4 appears in move history
    expect(screen.getByRole('button', { name: 'e4' })).toBeInTheDocument();

    // Invalid move displays clear inline error
    fireEvent.change(moveInput, { target: { value: 'e2e9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Unrecognized or illegal move/i);

    // Undo removes e4 and restores empty state
    fireEvent.click(screen.getByRole('button', { name: /Undo/i }));
    expect(screen.queryByRole('button', { name: 'e4' })).not.toBeInTheDocument();
  });

  it('switches themes in Settings modal and closes on Escape', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Settings & Themes/i }));
    expect(screen.getByRole('dialog', { name: /Settings & Themes/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Nordic Marble' }));
    expect(document.documentElement.dataset.theme).toBe('nordic');

    fireEvent.click(screen.getByRole('button', { name: 'Cyber Neon' }));
    expect(document.documentElement.dataset.theme).toBe('cyber');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Settings & Themes/i })).not.toBeInTheDocument();
  });

  it('validates custom FEN positions and launches custom matches cleanly', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /Board Editor \/ FEN/i }));
    const fenInput = screen.getByLabelText(/FEN String/i);
    const playBtn = screen.getByRole('button', { name: 'Play Custom Position' });

    // Invalid FEN disables submit and shows error
    fireEvent.change(fenInput, { target: { value: 'bad fen' } });
    expect(playBtn).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/Invalid FEN/i);

    // Selecting En Passant preset enables submit and launches game
    fireEvent.click(screen.getByRole('button', { name: 'En Passant' }));
    expect(playBtn).not.toBeDisabled();
    fireEvent.click(playBtn);

    expect(screen.getByRole('heading', { name: /Move History/i })).toBeInTheDocument();
  });

  it('requires two-step confirmation for resign and displays accurate match summary stats', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pass & Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Pass & Play Match' }));

    // Play 2 moves
    const moveInput = screen.getByLabelText(/Enter chess move/i);
    fireEvent.change(moveInput, { target: { value: 'e4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.change(moveInput, { target: { value: 'e5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    // First click switches to Confirm Resign
    fireEvent.click(screen.getByRole('button', { name: 'Resign' }));
    const confirmBtn = screen.getByRole('button', { name: 'Confirm Resign' });
    expect(confirmBtn).toBeInTheDocument();

    // Second click ends game and opens summary modal
    fireEvent.click(confirmBtn);
    expect(screen.getByRole('dialog', { name: /Black Player Wins/i })).toBeInTheDocument();
    expect(screen.getByText(/Result decided by Resignation/i)).toBeInTheDocument();

    // Rematch restarts cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/No moves yet/i)).toBeInTheDocument();
  });

  it('supports Fullscreen Maximize button, F hotkey, Zen HUD collapse, and Online Room menu', () => {
    const reqFs = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: reqFs,
    });

    render(<App />);

    // Online Room tab opens Create & Join forms
    fireEvent.click(screen.getByRole('tab', { name: 'Online Room' }));
    expect(screen.getByRole('button', { name: 'Create Online Room' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Join Room' }));
    expect(screen.getByLabelText(/6-Character Room Code/i)).toBeInTheDocument();

    // Enter match and test Zen HUD + Fullscreen hotkey
    fireEvent.click(screen.getByRole('tab', { name: 'Pass & Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Pass & Play Match' }));

    const zenBtn = screen.getByRole('button', { name: /Collapse HUD/i });
    fireEvent.click(zenBtn);
    expect(screen.getByRole('button', { name: /Show HUD panels/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    const fsBtn = screen.getByRole('button', { name: /Maximize fullscreen/i });
    fireEvent.click(fsBtn);
    expect(reqFs).toHaveBeenCalledTimes(1);

    // Hotkey F triggers fullscreen when not focused in input
    fireEvent.keyDown(window, { key: 'f' });
    expect(reqFs).toHaveBeenCalledTimes(2);
  });
});
