# Smart Helmet Locker - Design Guidelines

## Design Approach

**Reference-Based Approach**: Match the existing Figma design exactly for all user-facing locker interface screens. The web application must replicate the LCD touchscreen experience precisely. For admin panel sections, maintain visual consistency with the established dashboard design while adding necessary functionality.

## Core Design Principles

1. **Consistency First**: User interface must mirror the physical LCD touchscreen experience exactly
2. **Touch-Optimized**: All interactive elements designed for both touchscreen and mouse/keyboard input
3. **Clear Hierarchy**: Prominent status information, obvious CTAs, straightforward navigation
4. **Industrial Utility**: Clean, functional design appropriate for public kiosk/locker system

## Typography

**Font Family**: 
- Primary: Inter or similar clean sans-serif via Google Fonts
- Fallback: System UI fonts

**Type Scale**:
- Page Headers: 32px, bold (e.g., "WELCOME TO SMART HELMET LOCKER")
- Section Headers: 24px, semibold (e.g., "LOCKER: 2", "DATA DASHBOARD")
- Body Text: 16px, regular (status information, labels)
- Small Text: 14px, regular (metadata, timestamps)
- Button Text: 18px, medium

## Layout System

**Spacing Units**: Use Tailwind spacing primitives: 2, 4, 8, 12, 16, 20 units
- Component padding: p-4 to p-8
- Section spacing: py-12 to py-20
- Button padding: px-8 py-4
- Card/Container gaps: gap-4 to gap-8

**Grid Structure**:
- User pages: Single column, centered content (max-w-4xl)
- Admin Dashboard: Sidebar navigation (240px fixed) + Main content area
- Locker grid: 2-column grid for 2 lockers (responsive to single column on small screens)

## Component Library

### User Interface Components (Match Figma Exactly)

**Home Screen**:
- Header with "WELCOME TO SMART HELMET LOCKER" (centered, top)
- 2-column grid showing locker chambers (numbered 1 and 2)
- Each locker: Large numbered button with "LOCKER" label
- Footer: Two centered links - "How to Use" and "Continue as Admin"

**Locker Detail Pages**:
- Header with locker number and BACK button (top-right)
- Status card showing: Status, Mode, Temperature, Humidity, Remaining Time
- Primary action button: LOCK or UNLOCK (bottom-right, prominent)
- Service selection cards (Standard/Cleaning/Drying) with descriptions and pricing (right-aligned)

**Input Forms**:
- Simple labeled inputs: "Phone Number:", "6 Digit Pin:", "INSERT COIN" counter
- Large touch-friendly input fields
- PROCEED/LOCK/UNLOCK buttons (bottom-right positioning)

**OTP Recovery Flow**:
- Same layout as unlock page
- "Forgot PIN?" link below PIN input
- OTP page: Phone number entry → 6-digit OTP code input → Verify button
- Consistent header/footer structure

### Admin Panel Components

**Sidebar Navigation**:
- Fixed left sidebar (240px)
- Menu items: Home, Operations, Maintenance, Account
- "ADMIN" badge indicator (top-right of content area)
- Logout button at bottom

**Dashboard Cards**:
- Locker status cards: Display locker number, mode, temp, humidity, remaining time with status badge (Occupied/Unoccupied)
- Metric cards: Large number display + percentage change indicator (↑/↓) + "vs. previous 7 days" comparison
- Clean white/light background, subtle borders

**Operations Panel**:
- Remote control interface: Toggle switches for lock/unlock per locker
- Pricing adjustment: Editable price inputs for each service type
- Enable/disable locker toggles with clear state indicators
- Manual override controls: Time extension inputs, emergency unlock buttons

**Maintenance Dashboard**:
- Critical fault log table: Timestamp, Fault Type, Description, Acknowledge button
- Diagnostic readings: Real-time sensor data in card format (Chamber 1/2)
- Consumable alerts: Progress bars or status indicators for fragrance refill, UV-C lifetime
- Clear fault action buttons

**Account Page**:
- Simple form layout: Password change, contact info display
- Access log table: Timestamp, Admin user, Action
- System information section: Firmware version, Hardware ID (read-only displays)

**Modals/Popups**:
- Transaction history: Full-width modal with table, date range filters, export CSV button
- Confirmation dialogs for critical actions (unlock, clear logs)

## Buttons & Interactive Elements

**Primary Buttons**: 
- Large rectangular buttons (min 120px wide × 48px tall)
- Positioned consistently (typically bottom-right on user pages)
- Examples: LOCK, UNLOCK, PROCEED, Login

**Secondary Buttons**:
- Smaller size (100px × 40px)
- Examples: BACK (top-right), Acknowledge, Export

**Links**:
- Underlined text links
- Examples: "How to Use", "Continue as Admin", "Forgot PIN?"

**Status Badges**:
- Pill-shaped indicators
- Examples: "Occupied", "Unoccupied", status indicators in admin panel

## Navigation Patterns

**User Flow**: Linear progression through locker rental/unlock process with BACK button for reversal

**Admin Flow**: Sidebar navigation with persistent menu, section-based content switching

## Images

**No images required for this application**. The interface is purely functional with text, numbers, and status indicators. Icons from Heroicons (outline style) for:
- Navigation menu items (home, tools, shield, user icons)
- Status indicators (check, x, alert icons)
- Lock/unlock states (lock/unlock icons)
- Arrows for percentage changes

## Accessibility

- High contrast text on backgrounds
- Touch targets minimum 44×44px
- Clear focus states for keyboard navigation
- Screen reader labels for status information
- Error messages displayed prominently with inputs

## Responsive Behavior

**Desktop/Tablet (1024px+)**: Full layout as designed, sidebar + content
**Mobile (< 1024px)**: 
- Stack locker grid to single column
- Collapse sidebar to hamburger menu
- Maintain button sizes for touch accessibility
- Full-width forms and inputs