import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, Bell, Cpu } from 'lucide-react';
import OwnerSidebar from './OwnerSidebar';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import { hardwareBridge } from '../../services/hardwareBridge';

export default function OwnerLayout({ children }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [lotInfo, setLotInfo] = useState({ name: 'Loading facility...', address: '' });
  const [unreadNotifsCount, setUnreadNotifsCount] = useState(0);
  const [hwState, setHwState] = useState(() => hardwareBridge.getStateSnapshot());
  const { user } = useAuth();
  const location = useLocation();

  useEffect(() => {
    return hardwareBridge.subscribe(setHwState);
  }, []);

  const handleToggleHardware = async () => {
    if (hwState.serialConnected) {
      await hardwareBridge.disconnectSerial();
    } else {
      await hardwareBridge.connectSerial(115200);
    }
  };

  const fetchUnreadCount = async () => {
    try {
      const res = await api.get('/owner/notifications');
      if (Array.isArray(res.data)) {
        const unread = res.data.filter(n => !n.is_read).length;
        setUnreadNotifsCount(unread);
      }
    } catch (err) {
      console.warn('Could not fetch unread notifications count:', err);
    }
  };

  useEffect(() => {
    const fetchLotInfo = async () => {
      try {
        const res = await api.get('/owner/lot-settings');
        if (res.data) {
          setLotInfo({
            name: res.data.company_name || "Owner Parking Facility",
            address: res.data.address || "South Chennai"
          });
        }
      } catch (err) {
        console.warn('Could not fetch owner lot info:', err);
        setLotInfo({ name: "My Parking Facility", address: "South Chennai" });
      }
    };

    if (user && user.role === 'owner') {
      fetchLotInfo();
      fetchUnreadCount();
    }

    const interval = setInterval(() => {
      if (user && user.role === 'owner') {
        fetchUnreadCount();
      }
    }, 4000);

    const handleSettingsUpdate = () => {
      if (user && user.role === 'owner') {
        fetchLotInfo();
      }
    };

    const handleNotifsUpdate = () => {
      if (user && user.role === 'owner') {
        fetchUnreadCount();
      }
    };

    window.addEventListener('ownerLotSettingsUpdated', handleSettingsUpdate);
    window.addEventListener('ownerNotificationsUpdated', handleNotifsUpdate);
    return () => {
      clearInterval(interval);
      window.removeEventListener('ownerLotSettingsUpdated', handleSettingsUpdate);
      window.removeEventListener('ownerNotificationsUpdated', handleNotifsUpdate);
    };
  }, [user]);

  const getPageTitle = () => {
    const path = location.pathname;
    if (path === '/owner') return 'Overview Dashboard';
    if (path.includes('/esp32-config')) return 'ESP32 Hardware Configuration';
    if (path.includes('/live-parking')) return 'Live Parking Occupancy';
    if (path.includes('/bookings')) return 'Parking Bookings';
    if (path.includes('/calendar')) return 'Schedule & Occupancy Calendar';
    if (path.includes('/revenue')) return 'Revenue & Financial Analytics';
    if (path.includes('/slots')) return 'Parking Slot Management';
    if (path.includes('/analytics')) return 'Performance Analytics';
    if (path.includes('/notifications')) return 'Operational Alerts & Notifications';
    if (path.includes('/settings')) return 'Parking Lot Settings';
    if (path.includes('/account')) return 'Owner Profile & Security';
    return 'Owner Portal';
  };

  return (
    <div className="min-h-screen flex bg-[#F7F7F7] text-[#171717] font-['Plus_Jakarta_Sans',sans-serif]">
      {/* Sidebar Navigation */}
      <OwnerSidebar
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
        unreadNotifsCount={unreadNotifsCount}
        selectedLotName={lotInfo.name}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen overflow-x-hidden">
        
        {/* Top Header Bar */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 shadow-xs flex items-center justify-between">
          
          {/* Left Header Title & Mobile Hamburger */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#171717] transition-all"
              aria-label="Open sidebar"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div>
              <h1 className="text-lg font-extrabold text-[#171717] tracking-tight flex items-center gap-2">
                {getPageTitle()}
              </h1>
              <p className="text-xs text-slate-500 font-medium hidden sm:block">
                {lotInfo.name} {lotInfo.address ? `• ${lotInfo.address}` : ''}
              </p>
            </div>
          </div>

          {/* Right Header Actions */}
          <div className="flex items-center gap-3">
            
            {/* Non-intrusive Hardware Bridge Trigger */}
            {hwState.serialSupported && (
              <button
                type="button"
                onClick={handleToggleHardware}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition-all active:scale-95 ${
                  hwState.serialConnected
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                }`}
                title={hwState.serialConnected ? 'Disconnect USB ESP32 Receiver' : 'Connect ESP32 Receiver via USB Serial'}
              >
                <span className={`w-2 h-2 rounded-full ${hwState.serialConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                <Cpu className="w-3.5 h-3.5" />
                <span className="hidden md:inline">
                  {hwState.serialConnected ? 'Hardware Live' : 'Connect Hardware'}
                </span>
              </button>
            )}

            {/* Notifications Shortcut */}
            <Link
              to="/owner/notifications"
              className="relative p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifsCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse ring-2 ring-white" />
              )}
            </Link>

            {/* Profile Avatar */}
            <Link
              to="/owner/account"
              className="flex items-center gap-2.5 pl-2 pr-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-all"
            >
              <div className="w-7 h-7 rounded-lg bg-[#FFD21F] text-[#171717] flex items-center justify-center font-extrabold text-xs">
                {user?.name ? user.name.charAt(0).toUpperCase() : 'O'}
              </div>
              <span className="text-xs font-extrabold text-[#171717] hidden sm:inline">
                {user?.name?.split(' ')[0] || 'Owner'}
              </span>
            </Link>
          </div>
        </header>

        {/* View Page Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
