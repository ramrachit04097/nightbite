import { useState } from 'react';
import { AlertCircle, CheckCircle2, Play, RotateCcw, Upload, Volume2, X } from 'lucide-react';
import { getCustomSound, setCustomSound, playOrderConfirmedPing, playOrderRejectedPing, playOrderCompletedPing, playNewOrderAdminPing, playAdminCollectionCompletedPing } from '../../utils/sound';

interface SoundSlot {
  key: string;
  label: string;
  description: string;
  category: 'user' | 'admin';
  testPlay: () => void;
}

export function AdminSoundPanel() {
  const [customSounds, setCustomSounds] = useState<Record<string, string | null>>(() => ({
    user_order_accept: getCustomSound('user_order_accept'),
    user_order_reject: getCustomSound('user_order_reject'),
    user_order_completed: getCustomSound('user_order_completed'),
    admin_order_accepted: getCustomSound('admin_order_accepted'),
    admin_order_completed: getCustomSound('admin_order_completed'),
  }));

  const [uploadError, setUploadError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);

  const slots: SoundSlot[] = [
    {
      key: 'user_order_accept',
      label: 'Order Accept Sound',
      description: 'Played on the customer dashboard when their order is accepted by the store.',
      category: 'user',
      testPlay: () => playOrderConfirmedPing(),
    },
    {
      key: 'user_order_reject',
      label: 'Order Reject Sound',
      description: 'Played on the customer dashboard when their order is rejected (e.g. out of stock).',
      category: 'user',
      testPlay: () => playOrderRejectedPing(),
    },
    {
      key: 'user_order_completed',
      label: 'Order Completed Sound',
      description: 'Played on the customer dashboard when their order is collected and completed.',
      category: 'user',
      testPlay: () => playOrderCompletedPing(),
    },
    {
      key: 'admin_order_accepted',
      label: 'Order Accepted / New Order Sound',
      description: 'Played on the admin dashboard when a new customer order is placed or accepted.',
      category: 'admin',
      testPlay: () => playNewOrderAdminPing(),
    },
    {
      key: 'admin_order_completed',
      label: 'Order Completed Sound',
      description: 'Played on the admin dashboard when collection is confirmed for an order.',
      category: 'admin',
      testPlay: () => playAdminCollectionCompletedPing(),
    },
  ];

  const handleFileUpload = (key: string, file: File) => {
    setUploadError(null);
    setSuccessMessage(null);

    if (file.size > 2 * 1024 * 1024) {
      setUploadError('Audio file is too large. Please select an audio file under 2MB.');
      return;
    }

    setUploadingKey(key);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setCustomSound(key, dataUrl);
      setCustomSounds((prev) => ({ ...prev, [key]: dataUrl }));
      setUploadingKey(null);
      setSuccessMessage('Custom notification sound uploaded and saved successfully.');
    };
    reader.onerror = () => {
      setUploadingKey(null);
      setUploadError('Failed to read audio file.');
    };
    reader.readAsDataURL(file);
  };

  const handleReset = (key: string) => {
    setUploadError(null);
    setSuccessMessage(null);
    setCustomSound(key, null);
    setCustomSounds((prev) => ({ ...prev, [key]: null }));
    setSuccessMessage('Reset sound to default chime successfully.');
  };

  const userSlots = slots.filter((s) => s.category === 'user');
  const adminSlots = slots.filter((s) => s.category === 'admin');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-base font-bold text-neutral-900 flex items-center gap-2">
          <Volume2 className="w-5 h-5 text-[#0F5132]" aria-hidden="true" />
          <span>Custom Notification Sound Settings</span>
        </h2>
        <p className="mt-1 text-xs text-neutral-500">
          Upload custom audio files (.mp3, .wav, .ogg) to customize notification sounds across user and admin dashboards. If no custom file is uploaded, NightBite uses crisp built-in chimes.
        </p>
      </div>

      {successMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-[#0F5132]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="text-[#0F5132] hover:text-[#0B3D26]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {uploadError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{uploadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-red-700 hover:text-red-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* User Section */}
      <div className="space-y-3">
        <h3 className="font-display text-sm font-bold text-neutral-900 border-b border-neutral-200 pb-2">
          Customer (User) Sounds
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {userSlots.map((slot) => {
            const hasCustom = Boolean(customSounds[slot.key]);
            const isUploading = uploadingKey === slot.key;

            return (
              <div
                key={slot.key}
                className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-4 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-xs font-bold text-neutral-900">
                      {slot.label}
                    </h4>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        hasCustom ? 'bg-emerald-100 text-[#0F5132]' : 'bg-neutral-100 text-neutral-600'
                      }`}
                    >
                      {hasCustom ? 'Custom' : 'Default Chime'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-neutral-500 leading-relaxed">
                    {slot.description}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-neutral-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={slot.testPlay}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                  >
                    <Play className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
                    <span>Test Sound</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {hasCustom && (
                      <button
                        type="button"
                        title="Reset to default chime"
                        onClick={() => handleReset(slot.key)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-neutral-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md bg-[#0F5132] px-3 text-xs font-semibold text-white hover:bg-[#0B3D26]">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isUploading ? 'Uploading...' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="audio/*"
                        disabled={isUploading}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleFileUpload(slot.key, file);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Admin Section */}
      <div className="space-y-3 pt-4">
        <h3 className="font-display text-sm font-bold text-neutral-900 border-b border-neutral-200 pb-2">
          Admin Sounds
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {adminSlots.map((slot) => {
            const hasCustom = Boolean(customSounds[slot.key]);
            const isUploading = uploadingKey === slot.key;

            return (
              <div
                key={slot.key}
                className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-4 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-xs font-bold text-neutral-900">
                      {slot.label}
                    </h4>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        hasCustom ? 'bg-emerald-100 text-[#0F5132]' : 'bg-neutral-100 text-neutral-600'
                      }`}
                    >
                      {hasCustom ? 'Custom' : 'Default Chime'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-neutral-500 leading-relaxed">
                    {slot.description}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-neutral-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={slot.testPlay}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                  >
                    <Play className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
                    <span>Test Sound</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {hasCustom && (
                      <button
                        type="button"
                        title="Reset to default chime"
                        onClick={() => handleReset(slot.key)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-neutral-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md bg-[#0F5132] px-3 text-xs font-semibold text-white hover:bg-[#0B3D26]">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isUploading ? 'Uploading...' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="audio/*"
                        disabled={isUploading}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleFileUpload(slot.key, file);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
