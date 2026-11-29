import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { initialMaintenanceBrief } from '@/mocks/demo-data';
import { renderInWorkspace } from '@/test/render';
import { MaintenanceBrief } from './MaintenanceBrief';

// Bậc 2 — component: khuyến nghị do AI (LLM) soạn phải được gắn nhãn để KTV không nhầm với nguyên văn sổ tay.
describe('MaintenanceBrief', () => {
  it('marks every LLM-written recommendation and explains the label', () => {
    const { container } = renderInWorkspace(<MaintenanceBrief />);
    const cards = container.querySelectorAll<HTMLElement>('[data-origin]');
    expect(cards).toHaveLength(initialMaintenanceBrief.recommendations.length);
    cards.forEach(card => {
      expect(card.dataset.origin).toBe('LLM');
      expect(within(card).getByText('AI soạn')).toBeInTheDocument();
    });
    expect(screen.getByText(/do mô hình ngôn ngữ viết dựa trên sổ tay và có thể sai/)).toBeInTheDocument();
  });
});
