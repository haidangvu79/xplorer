import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import EncryptionDialog from '@/components/dialogs/EncryptionDialog';

const mockToast = vi.fn();

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

const mockEncryptFile = vi.fn();
const mockDecryptFile = vi.fn();

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    encryptFile: (...args: unknown[]) => mockEncryptFile(...args),
    decryptFile: (...args: unknown[]) => mockDecryptFile(...args),
  },
}));

describe('EncryptionDialog', () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    onComplete: vi.fn(),
    filePath: 'C:\\Users\\Test\\document.pdf',
    mode: 'encrypt' as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockEncryptFile.mockResolvedValue('C:\\Users\\Test\\document.pdf.enc');
    mockDecryptFile.mockResolvedValue('C:\\Users\\Test\\document.pdf');
  });

  describe('Visibility', () => {
    it('returns null when not open', () => {
      const { container } = render(<EncryptionDialog {...defaultProps} isOpen={false} />);
      expect(container.firstChild).toBeNull();
    });

    it('renders when open', () => {
      render(<EncryptionDialog {...defaultProps} />);
      expect(screen.getByText('titleEncrypt')).toBeInTheDocument();
    });
  });

  describe('Encrypt mode', () => {
    it('shows Encrypt File title', () => {
      render(<EncryptionDialog {...defaultProps} />);
      expect(screen.getByText('titleEncrypt')).toBeInTheDocument();
    });

    it('shows file name', () => {
      render(<EncryptionDialog {...defaultProps} />);
      expect(screen.getByText('document.pdf')).toBeInTheDocument();
    });

    it('shows AES-256-GCM description', () => {
      render(<EncryptionDialog {...defaultProps} />);
      expect(screen.getByText(/descEncrypt/)).toBeInTheDocument();
    });

    it('shows password and confirm password fields', () => {
      render(<EncryptionDialog {...defaultProps} />);
      expect(screen.getByText('passwordLabel')).toBeInTheDocument();
      expect(screen.getByText('confirmPasswordLabel')).toBeInTheDocument();
    });

    it('shows Encrypt button', () => {
      render(<EncryptionDialog {...defaultProps} />);
      expect(screen.getByLabelText('encryptFileAriaLabel')).toBeInTheDocument();
    });
  });

  describe('Decrypt mode', () => {
    const decryptProps = { ...defaultProps, mode: 'decrypt' as const };

    it('shows Decrypt File title', () => {
      render(<EncryptionDialog {...decryptProps} />);
      expect(screen.getByText('titleDecrypt')).toBeInTheDocument();
    });

    it('does not show confirm password field', () => {
      render(<EncryptionDialog {...decryptProps} />);
      expect(screen.queryByText('confirmPasswordLabel')).not.toBeInTheDocument();
    });

    it('shows Decrypt button', () => {
      render(<EncryptionDialog {...decryptProps} />);
      expect(screen.getByLabelText('decryptFileAriaLabel')).toBeInTheDocument();
    });
  });

  describe('Password validation', () => {
    it('shows error when password is empty', () => {
      render(<EncryptionDialog {...defaultProps} />);
      // The submit button should be disabled when password is empty
      expect(screen.getByLabelText('encryptFileAriaLabel')).toBeDisabled();
    });

    it('shows error when password is too short', async () => {
      render(<EncryptionDialog {...defaultProps} />);

      const passwordInput = screen.getByPlaceholderText('passwordPlaceholder');
      fireEvent.change(passwordInput, { target: { value: 'ab' } });

      const confirmInput = screen.getByPlaceholderText('confirmPasswordPlaceholder');
      fireEvent.change(confirmInput, { target: { value: 'ab' } });

      fireEvent.click(screen.getByLabelText('encryptFileAriaLabel'));

      await waitFor(() => {
        expect(screen.getByText('errorPasswordTooShort')).toBeInTheDocument();
      });
    });

    it('shows error when passwords do not match', async () => {
      render(<EncryptionDialog {...defaultProps} />);

      const passwordInput = screen.getByPlaceholderText('passwordPlaceholder');
      fireEvent.change(passwordInput, { target: { value: 'password123' } });

      const confirmInput = screen.getByPlaceholderText('confirmPasswordPlaceholder');
      fireEvent.change(confirmInput, { target: { value: 'different' } });

      fireEvent.click(screen.getByLabelText('encryptFileAriaLabel'));

      await waitFor(() => {
        expect(screen.getByText('errorPasswordMismatch')).toBeInTheDocument();
      });
    });
  });

  describe('Show/hide password', () => {
    it('toggles password visibility', () => {
      render(<EncryptionDialog {...defaultProps} />);

      const passwordInput = screen.getByPlaceholderText('passwordPlaceholder');
      expect(passwordInput).toHaveAttribute('type', 'password');

      const toggleBtn = screen.getByLabelText('showPassword');
      fireEvent.click(toggleBtn);

      expect(passwordInput).toHaveAttribute('type', 'text');
    });

    it('toggles confirm password visibility', () => {
      render(<EncryptionDialog {...defaultProps} />);

      const confirmInput = screen.getByPlaceholderText('confirmPasswordPlaceholder');
      expect(confirmInput).toHaveAttribute('type', 'password');

      const toggleBtn = screen.getByLabelText('showConfirmPassword');
      fireEvent.click(toggleBtn);

      expect(confirmInput).toHaveAttribute('type', 'text');
    });
  });

  describe('Encrypt action', () => {
    it('calls encryptFile with correct arguments on submit', async () => {
      render(<EncryptionDialog {...defaultProps} />);

      const passwordInput = screen.getByPlaceholderText('passwordPlaceholder');
      fireEvent.change(passwordInput, { target: { value: 'password123' } });

      const confirmInput = screen.getByPlaceholderText('confirmPasswordPlaceholder');
      fireEvent.change(confirmInput, { target: { value: 'password123' } });

      fireEvent.click(screen.getByLabelText('encryptFileAriaLabel'));

      await waitFor(() => {
        expect(mockEncryptFile).toHaveBeenCalledWith(
          'C:\\Users\\Test\\document.pdf',
          'password123',
        );
      });
    });

    it('calls onComplete and onClose on success', async () => {
      render(<EncryptionDialog {...defaultProps} />);

      fireEvent.change(screen.getByPlaceholderText('passwordPlaceholder'), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByPlaceholderText('confirmPasswordPlaceholder'), {
        target: { value: 'password123' },
      });

      fireEvent.click(screen.getByLabelText('encryptFileAriaLabel'));

      await waitFor(() => {
        expect(defaultProps.onComplete).toHaveBeenCalled();
        expect(defaultProps.onClose).toHaveBeenCalled();
      });
    });

    it('shows success toast on encrypt', async () => {
      render(<EncryptionDialog {...defaultProps} />);

      fireEvent.change(screen.getByPlaceholderText('passwordPlaceholder'), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByPlaceholderText('confirmPasswordPlaceholder'), {
        target: { value: 'password123' },
      });

      fireEvent.click(screen.getByLabelText('encryptFileAriaLabel'));

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'toastEncryptedTitle' }),
        );
      });
    });

    it('shows error toast on failure', async () => {
      mockEncryptFile.mockRejectedValue(new Error('Encryption failed'));

      render(<EncryptionDialog {...defaultProps} />);

      fireEvent.change(screen.getByPlaceholderText('passwordPlaceholder'), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByPlaceholderText('confirmPasswordPlaceholder'), {
        target: { value: 'password123' },
      });

      fireEvent.click(screen.getByLabelText('encryptFileAriaLabel'));

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'toastEncryptFailedTitle',
            variant: 'destructive',
          }),
        );
      });
    });
  });

  describe('Decrypt action', () => {
    const decryptProps = { ...defaultProps, mode: 'decrypt' as const };

    it('calls decryptFile on submit', async () => {
      render(<EncryptionDialog {...decryptProps} />);

      fireEvent.change(screen.getByPlaceholderText('passwordPlaceholder'), {
        target: { value: 'password123' },
      });

      fireEvent.click(screen.getByLabelText('decryptFileAriaLabel'));

      await waitFor(() => {
        expect(mockDecryptFile).toHaveBeenCalledWith(
          'C:\\Users\\Test\\document.pdf',
          'password123',
        );
      });
    });
  });

  describe('Cancel and Close', () => {
    it('calls onClose when Cancel is clicked', () => {
      render(<EncryptionDialog {...defaultProps} />);
      fireEvent.click(screen.getByLabelText('cancel'));
      expect(defaultProps.onClose).toHaveBeenCalled();
    });

    it('calls onClose when close button is clicked', () => {
      render(<EncryptionDialog {...defaultProps} />);
      fireEvent.click(screen.getByLabelText('closeAriaLabel'));
      expect(defaultProps.onClose).toHaveBeenCalled();
    });

    it('calls onClose on Escape key', () => {
      render(<EncryptionDialog {...defaultProps} />);
      const dialog = screen.getByText('titleEncrypt').closest('div[class*="bg-xp-surface"]')!;
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(defaultProps.onClose).toHaveBeenCalled();
    });
  });

  describe('Keyboard shortcuts', () => {
    it('submits on Enter key with valid password', async () => {
      render(<EncryptionDialog {...defaultProps} />);

      fireEvent.change(screen.getByPlaceholderText('passwordPlaceholder'), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByPlaceholderText('confirmPasswordPlaceholder'), {
        target: { value: 'password123' },
      });

      const dialog = screen.getByText('titleEncrypt').closest('div[class*="bg-xp-surface"]')!;
      fireEvent.keyDown(dialog, { key: 'Enter' });

      await waitFor(() => {
        expect(mockEncryptFile).toHaveBeenCalled();
      });
    });
  });
});
