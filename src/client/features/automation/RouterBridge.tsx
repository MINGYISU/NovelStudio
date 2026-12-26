import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { connectRouter } from './router.ts';

export function RouterBridge() {
  const navigate = useNavigate();
  useEffect(() => connectRouter((to) => void navigate(to)), [navigate]);
  return null;
}
