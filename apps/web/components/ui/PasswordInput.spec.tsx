import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { PasswordInput } from './PasswordInput';

function Field() {
  const [value, setValue] = useState('');
  return (
    <PasswordInput
      label="Mot de passe"
      autoComplete="current-password"
      value={value}
      onChange={setValue}
    />
  );
}

describe('PasswordInput', () => {
  it('hides the password, then shows and hides it again with the eye button', async () => {
    render(<Field />);
    const input = screen.getByLabelText('Mot de passe');
    const user = userEvent.setup();
    await user.type(input, 'Secret-42!');
    expect(input).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Afficher la saisie' }));
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue('Secret-42!');
    const hide = screen.getByRole('button', { name: 'Masquer la saisie' });
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    await user.click(hide);
    expect(input).toHaveAttribute('type', 'password');
  });
});
