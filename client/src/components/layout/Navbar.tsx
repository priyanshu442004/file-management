import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { NavClock } from './NavClock';
import {
  ChevronDown,
  LogOut,
  Menu,
} from 'lucide-react';

export const Navbar: React.FC<{ onMenu: () => void }> = ({ onMenu }) => {
  const { user, logout } = useAuth();
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  return (
    <header className="h-14 shrink-0 bg-white border-b border-slate-200 z-30 flex items-center justify-between px-3 sm:px-4">
      {/* Left: Official Logo */}
      <div className="flex items-center gap-2">
        <button type="button" onClick={onMenu} aria-label="Toggle menu" title="Menu" className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer">
          <Menu className="w-5 h-5" />
        </button>
        <Link to="/dashboard" className="flex items-center hover:opacity-90 transition">
          <img
            src="/logo.png"
            alt="Agarwal & Saxena - Chartered Accountants"
            className="h-8 sm:h-9 w-auto object-contain"
          />
        </Link>
      </div>

      {/* Right: Clock, Profile */}
      <div className="flex items-center space-x-3">
        {/* Live date & time */}
        <NavClock />

        {/* Profile Menu */}
        <div className="relative">
          <button
            onClick={() => setShowProfileMenu(!showProfileMenu)}
            className="flex items-center space-x-2.5 p-1 rounded-lg hover:bg-slate-100 transition"
          >
            <div className="w-7 h-7 rounded-full bg-slate-800 text-white flex items-center justify-center font-medium text-xs shadow-sm">
              {user?.name.charAt(0) || 'U'}
            </div>
            <div className="text-left hidden md:block">
              <div className="text-xs font-semibold text-slate-800 leading-tight">{user?.name}</div>
              <div className="text-[10px] text-slate-500 leading-tight">{user?.email}</div>
            </div>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {showProfileMenu && <div className="fixed inset-0 z-40" onClick={() => setShowProfileMenu(false)} />}
          {showProfileMenu && (
            <div className="absolute right-0 mt-2 w-48 bg-white rounded-lg shadow-xl border border-slate-200 py-1.5 z-50 text-xs">
              <div className="px-3 py-2 border-b border-slate-100">
                <p className="font-semibold text-slate-800">{user?.name}</p>
                <p className="text-slate-500 text-[10px] truncate">{user?.email}</p>
              </div>
              <button
                onClick={logout}
                className="w-full text-left px-3 py-2 flex items-center space-x-2 text-red-600 hover:bg-red-50 transition font-medium"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>

      </div>
    </header>
  );
};
