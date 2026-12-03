import { Button } from '@/components/ui/button';
import { motion } from 'motion/react';
import { User, Users } from 'lucide-react';

export function SessionSelection({ onSelect }: { onSelect: (type: 'solo' | 'party') => void }) {
  return (
    <motion.div className="max-w-md mx-auto space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h2 className="text-3xl font-black uppercase text-center">Select Session</h2>
      <Button onClick={() => onSelect('solo')} className="w-full h-24 text-xl rounded-3xl gap-4"><User /> Solo</Button>
      <Button onClick={() => onSelect('party')} variant="outline" className="w-full h-24 text-xl rounded-3xl gap-4"><Users /> Party Session</Button>
    </motion.div>
  );
}
