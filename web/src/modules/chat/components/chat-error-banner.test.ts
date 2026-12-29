import { describe, expect, mock, test } from 'bun:test';
import React from 'react';
import { ChatErrorBannerView } from './chat-error-banner';

function findOnClick(node: React.ReactNode): (() => void) | undefined {
  if (!React.isValidElement(node)) return undefined;
  const props = node.props as { onClick?: unknown; children?: React.ReactNode };
  if (typeof props.onClick === 'function') return props.onClick as () => void;
  const children = Array.isArray(props.children) ? props.children : [props.children];
  for (const child of children) {
    const found = findOnClick(child);
    if (found) return found;
  }
  return undefined;
}

describe('ChatErrorBanner', () => {
  test('invokes the retry callback when the retry action is activated', () => {
    const onRetry = mock(() => {});
    const tree = ChatErrorBannerView({
      error: 'Network failed',
      onRetry,
      retrying: false,
      t: key => key,
    });

    const onClick = findOnClick(tree);
    expect(onClick).toBeDefined();
    onClick?.();

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('does not render a retry action without an onRetry handler', () => {
    const tree = ChatErrorBannerView({
      error: 'Network failed',
      t: key => key,
    });

    expect(findOnClick(tree)).toBeUndefined();
  });
});
