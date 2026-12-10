import { MessageCircle } from 'lucide-react';

type Props = {
  whatsappNumber?: string;
  pageSlug?: string;
};

export function FloatingWhatsApp({ whatsappNumber, pageSlug }: Props) {
  const digits = (whatsappNumber || '').replace(/[^\d]/g, '');
  if (!digits) return null;

  const slug = (pageSlug || '').toLowerCase();
  let prefill =
    "Hello, I'm interested in your roofing services. Can I get a free roof inspection?";
  if (slug.includes('repair')) {
    prefill = 'Hello, I need help with a roof repair.';
  } else if (slug.includes('storm')) {
    prefill = "Hello, my roof has storm damage. I'd like an inspection.";
  } else if (slug.includes('contact')) {
    prefill = "Hello, I'd like to speak with your team.";
  }

  const href = `https://wa.me/${digits}?text=${encodeURIComponent(prefill)}`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold shadow-lg transition hover:scale-[1.03] md:bottom-8 md:right-8"
      style={{ backgroundColor: '#25D366', color: '#FFFFFF' }}
      aria-label="Chat on WhatsApp"
    >
      <MessageCircle className="h-5 w-5" />
      <span className="hidden sm:inline">WhatsApp</span>
    </a>
  );
}
