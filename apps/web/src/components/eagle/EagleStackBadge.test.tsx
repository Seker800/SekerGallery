import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { EagleStackBadge } from './EagleStackBadge';
afterEach(cleanup);
it('shows a persistent, accessible stack count only when multiple photos are visible', () => {
  const view = render(<EagleStackBadge count={1} />);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  view.rerender(<EagleStackBadge count={3} />);
  expect(screen.getByRole('img', { name: '照片组，共 3 张' })).toHaveTextContent('3');
  view.rerender(<EagleStackBadge count={0} />);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});

it('keeps the stack count beside the favorite heart and shows the heart on a single photo', () => {
  const view = render(<EagleStackBadge count={3} favorite />);
  expect(screen.getByRole('img', { name: '照片组，共 3 张' })).toBeVisible();
  expect(screen.getByRole('img', { name: '已收藏' })).toBeVisible();
  view.rerender(<EagleStackBadge count={1} favorite />);
  expect(screen.getByRole('img', { name: '已收藏' })).toBeVisible();
  expect(screen.queryByRole('img', { name: /照片组/ })).toBeNull();
  view.rerender(<EagleStackBadge count={3} />);
  expect(screen.queryByRole('img', { name: '已收藏' })).toBeNull();
});

it('shows the current cover in an expanded group without a second group count', () => {
  const view = render(<EagleStackBadge count={0} cover favorite />);
  expect(screen.getByRole('img', { name: '当前主图' })).toHaveTextContent('主图');
  expect(screen.getByRole('img', { name: '已收藏' })).toBeVisible();
  expect(screen.queryByRole('img', { name: /照片组/ })).toBeNull();
  view.rerender(<EagleStackBadge count={0} />);
  expect(screen.queryByRole('img', { name: '当前主图' })).toBeNull();
});
