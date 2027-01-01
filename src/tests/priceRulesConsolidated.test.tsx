// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {PriceRulesView} from '@/src/components/views/PriceRulesView';
import {createDemoWorkspace} from '@/src/lib/demoData';
import type {TenantWorkspace} from '@/src/types/domain';

describe('Consolidated PriceRulesView', () => {
  it('renders unified rules once in table, triggers Preview/Run Rules from single header, and opens New Rule modal', async () => {
    const demo = createDemoWorkspace();
    const now = '2026-12-29T00:00:00.000Z';
    const workspace: TenantWorkspace = {
      ...demo,
      repricingRules: [
        {
          id: 'r-ebay',
          org_id: demo.organization.id,
          name: 'Ebay',
          platform: 'ebay',
          platforms: ['ebay'],
          category: null,
          condition_filter: null,
          language_filter: null,
          min_market_price: null,
          strategy: 'pct_above',
          adjustment_value: 15,
          min_margin_percent: 15,
          floor_price: 1.99,
          ceiling_price: null,
          rounding_mode: 'charm',
          priority: 10,
          auto_apply: false,
          is_active: true,
          created_at: now,
          updated_at: now,
        },
        {
          id: 'r-ebay-custom',
          org_id: demo.organization.id,
          name: 'eBay Custom Rule',
          platform: 'ebay',
          platforms: ['ebay'],
          category: 'Pokémon',
          condition_filter: 'NM',
          language_filter: null,
          min_market_price: null,
          strategy: 'pct_below',
          adjustment_value: 5,
          min_margin_percent: 10,
          floor_price: 2.99,
          ceiling_price: null,
          rounding_mode: 'charm',
          priority: 20,
          auto_apply: false,
          is_active: true,
          created_at: now,
          updated_at: now,
        },
      ],
      priceRules: [],
    };

    const onRunRepricing = vi.fn().mockResolvedValue({
      generated: 2,
      skippedManual: 0,
      skippedNullMarket: 0,
    });
    const onEvaluatePriceRules = vi.fn().mockResolvedValue({
      queuedCount: 1,
      autoAppliedCount: 0,
      candidates: [],
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <PriceRulesView
            workspace={workspace}
            categories={['Pokémon']}
            onUpdateFeeConfig={vi.fn()}
            onSaveRepricingRule={vi.fn()}
            onDeleteRepricingRule={vi.fn()}
            onRunRepricing={onRunRepricing}
            onApproveProposal={vi.fn()}
            onRejectProposal={vi.fn()}
            onClearManualOverride={vi.fn()}
            onSavePriceRule={vi.fn()}
            onDeletePriceRule={vi.fn()}
            onEvaluatePriceRules={onEvaluatePriceRules}
            onOpenMarketplaces={vi.fn()}
          />
        </ToastProvider>,
      );
    });

    // Single merged header
    expect(container.textContent).toContain('Price Rules (2)');
    expect(container.textContent).not.toContain('Automatic Repricing Rules');
    expect(container.textContent).not.toContain('Pricing Rules (2)');
    expect(container.textContent).toContain('Edit channel fees in Marketplaces');

    // Both rules appear once (only in the unified table, no duplicate card grid)
    const rulesTable = container.querySelector('table');
    const tableRows = Array.from(rulesTable?.querySelectorAll('tbody tr') ?? []);
    expect(tableRows).toHaveLength(2);
    const ebayMatches = tableRows.filter((tr) => tr.textContent?.includes('eBay Custom Rule'));
    expect(ebayMatches).toHaveLength(1);

    // Plain-English formula badge, no raw "Market ×" / "If listed on", sequential #1/#2 ranks, and hidden pagination for <=25 rules
    expect(container.textContent).toContain('Market + 15%');
    expect(container.textContent).toContain('#1');
    expect(container.textContent).toContain('#2');
    expect(container.textContent).not.toContain('Market ×');
    expect(container.textContent).not.toContain('If listed on');
    expect(container.querySelectorAll('[aria-label="Rows per page"]')).toHaveLength(1);
    expect(container.querySelector('button[aria-label="Edit eBay Custom Rule"]')).toBeTruthy();

    // Permanently expanded form is not on page before clicking + New Rule
    expect(container.textContent).not.toContain('Add a New Price Rule');

    // Trigger Preview (Dry Run) and Run Rules from single header
    const previewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Preview',
    );
    expect(previewBtn).toBeTruthy();
    await act(async () => {
      previewBtn?.click();
    });
    expect(onEvaluatePriceRules).toHaveBeenCalledWith(true);

    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Run Rules'),
    );
    expect(runBtn).toBeTruthy();
    await act(async () => {
      runBtn?.click();
    });
    expect(onRunRepricing).toHaveBeenCalledTimes(1);
    expect(onEvaluatePriceRules).toHaveBeenCalledWith(false);

    // Click New Rule (no duplicate '+') to open modal with Channel Markup vs Auto-Repricing switch
    const newRuleBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'New Rule',
    );
    expect(newRuleBtn).toBeTruthy();
    await act(async () => {
      newRuleBtn?.click();
    });
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('Channel Markup');
    expect(dialog?.textContent).toContain('Auto-Repricing');

    const autoTab = Array.from(dialog?.querySelectorAll('[role="tab"]') ?? []).find((t) =>
      t.textContent?.includes('Auto-Repricing'),
    ) as HTMLButtonElement | undefined;
    expect(autoTab).toBeTruthy();
    await act(async () => {
      autoTab?.click();
    });

    expect(dialog?.textContent).toContain(
      'Use negative % to discount; only the highest matching tier applies.',
    );
    expect(dialog?.textContent).toContain('Filters & Guardrails');
    const priorityTipBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find((b) =>
      b.getAttribute('aria-label')?.startsWith('Priority:'),
    );
    expect(priorityTipBtn).toBeTruthy();
    await act(async () => {
      priorityTipBtn?.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
      priorityTipBtn?.focus();
    });
    expect(document.body.querySelector('[role="tooltip"]')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('disables Preview/Run when 0 rules exist, hides DataTable toolbars, and shows starter templates', async () => {
    const demo = createDemoWorkspace();
    const workspace: TenantWorkspace = {
      ...demo,
      repricingRules: [],
      priceRules: [],
      repricingProposals: [],
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <PriceRulesView
            workspace={workspace}
            categories={['Pokémon']}
            onUpdateFeeConfig={vi.fn()}
            onSaveRepricingRule={vi.fn()}
            onDeleteRepricingRule={vi.fn()}
            onRunRepricing={vi.fn()}
            onApproveProposal={vi.fn()}
            onRejectProposal={vi.fn()}
            onClearManualOverride={vi.fn()}
            onSavePriceRule={vi.fn()}
            onDeletePriceRule={vi.fn()}
            onEvaluatePriceRules={vi.fn()}
            onOpenMarketplaces={vi.fn()}
            onOpenActionCenterPricing={vi.fn()}
          />
        </ToastProvider>,
      );
    });

    const previewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Preview',
    ) as HTMLButtonElement | undefined;
    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Run Rules'),
    ) as HTMLButtonElement | undefined;
    expect(previewBtn?.disabled).toBe(true);
    expect(previewBtn?.getAttribute('title')).toBe('Create a rule first');
    expect(runBtn?.disabled).toBe(true);
    expect(runBtn?.getAttribute('title')).toBe('Create a rule first');

    // Empty state hides DataTable toolbar and shows starter templates + collapsed suggestions row
    expect(container.textContent).not.toContain('Comfortable');
    expect(container.textContent).toContain('Create Rule');
    expect(container.textContent).toContain('30/60d Aging Markdown');
    expect(container.textContent).toContain('Market Drop Match');
    expect(container.textContent).toContain('Price Suggestions Waiting for Approval (0)');
    expect(container.textContent).toContain('Action Center → Pending Price Changes');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

describe('PriceRules rule modal dirty-close', () => {
  const buttonByText = (root: ParentNode, text: string) =>
    Array.from(root.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === text,
    ) as HTMLButtonElement | undefined;

  const setInputValue = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  };

  const openRuleModal = async (container: HTMLElement, tab: 'Channel Markup' | 'Auto-Repricing') => {
    await act(async () => {
      buttonByText(container, 'New Rule')?.click();
    });
    if (tab === 'Auto-Repricing') {
      const dialog = document.body.querySelector('[role="dialog"]');
      const autoTab = Array.from(dialog?.querySelectorAll('[role="tab"]') ?? []).find(
        (item) => item.textContent?.includes('Auto-Repricing'),
      ) as HTMLButtonElement | undefined;
      expect(autoTab).toBeTruthy();
      await act(async () => {
        autoTab?.click();
      });
    }
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    return dialog as HTMLElement;
  };

  const renderPriceRules = async () => {
    const demo = createDemoWorkspace();
    const workspace: TenantWorkspace = {
      ...demo,
      repricingRules: [],
      priceRules: [],
      repricingProposals: [],
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <PriceRulesView
            workspace={workspace}
            categories={['Pokémon']}
            onUpdateFeeConfig={vi.fn()}
            onSaveRepricingRule={vi.fn().mockResolvedValue(undefined)}
            onDeleteRepricingRule={vi.fn()}
            onRunRepricing={vi.fn()}
            onApproveProposal={vi.fn()}
            onRejectProposal={vi.fn()}
            onClearManualOverride={vi.fn()}
            onSavePriceRule={vi.fn().mockResolvedValue(undefined)}
            onDeletePriceRule={vi.fn()}
            onEvaluatePriceRules={vi.fn()}
            onOpenMarketplaces={vi.fn()}
          />
        </ToastProvider>,
      );
    });

    return {
      container,
      cleanup: async () => {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      },
    };
  };

  it('prompts before closing when Channel Markup fields are edited', async () => {
    const {container, cleanup} = await renderPriceRules();

    try {
      const dialog = await openRuleModal(container, 'Channel Markup');
      const nameInput = dialog.querySelector(
        'input[placeholder="e.g. Pokémon Singles 2% Below Market"]',
      ) as HTMLInputElement | null;
      expect(nameInput).toBeTruthy();
      await act(async () => {
        setInputValue(nameInput!, 'Edited Channel Rule');
      });

      await act(async () => {
        buttonByText(dialog, 'Cancel')?.click();
      });
      const alert = document.body.querySelector('[role="alertdialog"]');
      expect(alert?.textContent).toContain('Discard unsaved rule changes?');
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();

      await act(async () => {
        buttonByText(alert!, 'Keep editing')?.click();
      });
      expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();

      await act(async () => {
        buttonByText(document.body.querySelector('[role="dialog"]')!, 'Cancel')?.click();
      });
      const confirmAlert = document.body.querySelector('[role="alertdialog"]');
      expect(confirmAlert).toBeTruthy();
      await act(async () => {
        buttonByText(confirmAlert!, 'Discard changes')?.click();
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('prompts before closing when Auto-Repricing fields are edited', async () => {
    const {container, cleanup} = await renderPriceRules();

    try {
      let dialog = await openRuleModal(container, 'Auto-Repricing');
      const nameInput = dialog.querySelector('input[type="text"]') as HTMLInputElement | null;
      expect(nameInput?.value).toBe('Slow-Mover Markdown');
      await act(async () => {
        setInputValue(nameInput!, 'Edited Auto Rule');
      });

      await act(async () => {
        buttonByText(dialog, 'Cancel')?.click();
      });
      const alert = document.body.querySelector('[role="alertdialog"]');
      expect(alert?.textContent).toContain('Discard unsaved rule changes?');
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();

      await act(async () => {
        buttonByText(alert!, 'Keep editing')?.click();
      });
      expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
      dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;

      // Revert the name and confirm a clean Auto-Repricing form closes without a prompt.
      await act(async () => {
        setInputValue(dialog.querySelector('input[type="text"]') as HTMLInputElement, 'Slow-Mover Markdown');
      });
      await act(async () => {
        buttonByText(dialog, 'Cancel')?.click();
      });
      expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();

      // A nested Filters & Guardrails field must also mark the form dirty.
      dialog = await openRuleModal(container, 'Auto-Repricing');
      await act(async () => {
        Array.from(dialog.querySelectorAll('button'))
          .find((button) => button.textContent?.includes('Filters & Guardrails'))
          ?.click();
      });
      const setFilter = dialog.querySelector(
        'input[placeholder="e.g. Evolving Skies, 30C"]',
      ) as HTMLInputElement | null;
      expect(setFilter).toBeTruthy();
      await act(async () => {
        setInputValue(setFilter!, 'Evolving Skies');
      });
      await act(async () => {
        buttonByText(dialog, 'Cancel')?.click();
      });
      const nestedAlert = document.body.querySelector('[role="alertdialog"]');
      expect(nestedAlert?.textContent).toContain('Discard unsaved rule changes?');
      await act(async () => {
        buttonByText(nestedAlert!, 'Discard changes')?.click();
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
