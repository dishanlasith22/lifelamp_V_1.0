import { render, screen } from '@testing-library/react';
import { Markdown } from '../lib/markdown.jsx';

describe('Markdown', () => {
  it('renders emoji lists without an extra bullet, and a list that follows a sentence directly', () => {
    const { container } = render(
      <Markdown
        text={'Three things matter:\n- 🔥 **Heat** rises\n- 💧 Water cools\n\n1. First\n2. Second'}
      />,
    );
    expect(screen.getByText('Three things matter:').tagName).toBe('P');
    const [ul, ol] = container.querySelectorAll('ul, ol');
    expect(ul.className).toContain('list-none');
    expect(ul.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('Heat').tagName).toBe('STRONG');
    expect(ol.className).toContain('list-decimal');
  });

  it('keeps normal bullets for plain list items', () => {
    const { container } = render(<Markdown text={'- one\n- two'} />);
    expect(container.querySelector('ul').className).toContain('list-disc');
  });
});
