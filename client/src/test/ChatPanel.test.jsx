import { describe, it, expect, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatPanel } from '../components/ChatPanel.jsx';
import { renderWithProviders, mockFetch } from './renderApp.jsx';
import i18n from '../lib/i18n.js';

beforeEach(() => i18n.changeLanguage('en'));

const base = {
  '/chat/messages': { roleMode: 'auto', messages: [] },
  '/languages': { languages: [] },
};

describe('ChatPanel', () => {
  it('shows the crisis support card with helplines above the reply', async () => {
    mockFetch({
      ...base,
      '/chat/message': {
        reply: 'I am really glad you told me.',
        activeRole: null,
        safety: { level: 'crisis', category: 'suicide' },
        helplines: [
          { id: 1, country: 'LK', name: 'CCCline', phone: '1333', verified_at: null },
          { id: 2, country: 'XX', name: 'Find a Helpline', url: 'https://findahelpline.com' },
        ],
        detectedKeysSaved: [],
        wallet: { balance: 0, freeLeft: null },
      },
    });
    renderWithProviders(<ChatPanel />, { path: '/chat' });
    await userEvent.type(await screen.findByRole('textbox'), 'I want to die');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('You are not alone');
    expect(screen.getByRole('link', { name: /Call 1333/ })).toHaveAttribute('href', 'tel:1333');
    expect(screen.getByRole('link', { name: /Find a helpline/ })).toHaveAttribute(
      'href',
      'https://findahelpline.com',
    );
    expect(screen.getByText('I am really glad you told me.')).toBeInTheDocument();
  });

  it('offers to save a suggested reminder and shows noted topics', async () => {
    const fetchMock = mockFetch({
      ...base,
      '/reminders': { id: 'r1' },
      '/chat/message': {
        reply: 'Sure, I can remind you.',
        activeRole: 'assistant',
        safety: { level: 'none', category: 'none' },
        detectedKeysSaved: [
          { topicKey: 'time_management', signal: 'weakness', labels: { en: 'Time management' } },
        ],
        reminderSuggestion: { text: 'Pay the bill', dueAt: '2030-01-01T03:30:00.000Z', repeat: null },
        wallet: { balance: 0, freeLeft: 98 },
      },
    });
    renderWithProviders(<ChatPanel />, { path: '/chat' });
    await userEvent.type(await screen.findByRole('textbox'), 'remind me');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Noted: Time management')).toBeInTheDocument();
    expect(screen.getByText(/98 free messages left/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save reminder?' }));
    await waitFor(() => expect(screen.getByText('Reminder saved')).toBeInTheDocument());
    const call = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith('/reminders') && init?.method === 'POST',
    );
    expect(JSON.parse(call[1].body)).toMatchObject({ text: 'Pay the bill', source: 'chat' });
  });

  it('offers a Pi top-up when free messages and points are used up', async () => {
    mockFetch({
      ...base,
      '/chat/message': {
        __status: 402,
        body: { error: { code: 'INSUFFICIENT_POINTS', message: 'x', needed: 1 } },
      },
    });
    renderWithProviders(<ChatPanel />, { path: '/chat' });
    await userEvent.type(await screen.findByRole('textbox'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await userEvent.click(await screen.findByRole('button', { name: /Top up with Pi/ }));
    expect(await screen.findByRole('dialog', { name: 'Top up with Pi' })).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('hello');
  });
});
