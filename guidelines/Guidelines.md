<!--

System Guidelines

Use this file to provide the AI with rules and guidelines you want it to follow.
This template outlines a few examples of things you can add. You can add your own sections and format it to suit your needs

--------------

# Design system guidelines
These rules define the visual identity of the Smart Helmet Locker system UI.
All generated UI must strictly follow these color and typography tokens.

--------------

# Color System

The application uses a minimal color system composed of primary, status, chart, and neutral colors.

Use colors consistently based on their semantic purpose. Avoid introducing additional colors unless absolutely necessary.

## Primary Color

Primary color is used for the main interactive elements of the interface.

* Royal Blue
  * Hex : #2D52B3
  * Usage :
    * Primary buttons
    * Sidebar highlights
    * Links
    * Active navigation items
    * Focus indicators
    * Main call-to-action components

Rules:

* Primary color should be the dominant accent in the UI.
* Avoid using multiple strong colors together when primary blue is already present.

--------------

## Status Colors

Status colors represent system states, alerts, and machine conditions.

### Success / Active

* Emerald Green
  * Hex : #22A85C
  * Usage :
    * Successful transactions
    * Locker availability
    * System active indicators
    * Confirmation messages

Rules:

* Use only when representing success or operational status.

---

### Error / Danger

* Red
  * Hex : #E01515
  * Usage :
    * Fault alerts
    * Hardware failures
    * Locked states
    * Critical system warnings

Rules:

* Red must only be used for destructive or critical feedback.

---

### Warning

* Amber Yellow
  * Hex : #F5C520
  * Usage :
    * Low consumables
    * Attention alerts
    * Coin insertion prompts
    * Warning states

Rules:

* Warning colors should always appear with clear iconography or labels.

--------------

## Chart Colors

Chart colors are used exclusively for data visualization.

* Warm Orange
  * Hex : #F5832A
  * Usage :
    * Primary chart data

* Coral Pink
  * Hex : #E8256A
  * Usage :
    * Secondary chart data

Rules:

* Charts should not introduce new colors unless absolutely required.
* Limit charts to a maximum of 3 distinct colors.

--------------

## Neutral Colors

Neutral colors are used for layout structure and readability.

### Dark Neutral

* Near Black
  * Hex : #171717
  * Usage :
    * Primary body text
    * Dark mode background
    * Headings

Rules:

* Body text should always prioritize readability.

---

### Light Neutral

* Light Gray
  * Hex : #EBEBEB
  * Usage :
    * Cards
    * Surface backgrounds
    * Secondary layout containers
    * Input backgrounds

Rules:

* Use light gray to separate UI sections instead of adding borders.

--------------

# Typography

Typography must remain consistent across the entire system.

## Font Family

* Inter

Type : Sans Serif

Usage:

* Primary font for all UI text
* Headings
* Buttons
* Labels
* Tables
* Form inputs

Rules:

* Do not mix multiple font families.
* Maintain clear hierarchy using font size and weight rather than color.

--------------

# Design Philosophy

The Smart Helmet Locker interface should follow these design principles:

* Professional and modern appearance
* Minimalistic layout with clear hierarchy
* Strong readability for kiosk displays
* Large touch-friendly components
* High contrast for outdoor visibility
* Clear visual feedback for machine status

--------------

# Temporary Database Guidelines

During the design and prototype stage, the application must NOT use a real database server.
Instead, the system will simulate a database using static JSON files.

The purpose of this temporary database is to allow UI components and application features to function
as if they are connected to a real backend.

All UI features should read and write data using this simulated database structure.

--------------

## Database Structure

The project must contain a folder named:

database/

This folder acts as the temporary database.

Each JSON file inside this folder represents one database table.

Example structure:

database/
    users.json
    lockers.json
    transactions.json
    machineStatus.json
    notifications.json

Rules:

* Each JSON file represents a single table
* File names should use lowercase and plural naming
* JSON files must contain arrays of objects
* Each object represents a row/record

Example:

users.json

[
  {
    "id": 1,
    "name": "John Doe",
    "phone": "09123456789",
    "role": "user",
    "createdAt": "2026-03-10T10:00:00"
  }
]

--------------

## Data Access Rules

All UI features must retrieve and manipulate data from the JSON files inside the database folder.

The system should simulate common database operations:

* Create
* Read
* Update
* Delete

These operations should behave as if the application is connected to a real backend.

Examples of simulated operations:

* Creating a transaction → append a new object to transactions.json
* Updating locker status → update a field in lockers.json
* Reading locker availability → fetch records from lockers.json
* Viewing transaction history → read from transactions.json

--------------

## ID Management

Each record must include a unique ID.

Rules:

* Use incremental numeric IDs
* IDs must be unique within each JSON file
* When creating new records, generate the next available ID

Example:

{
  "id": 7
}

--------------

## Data Relationships

Relationships between tables should be represented using IDs.

Example:

transactions.json

[
  {
    "id": 15,
    "lockerId": 2,
    "userId": 3,
    "mode": "cleaning",
    "status": "completed"
  }
]

This references:

users.json
lockers.json

--------------

## Purpose of This System

This temporary JSON database exists to:

* allow UI prototypes to function without a backend
* simulate real application behavior
* support UI development and testing
* simplify integration with the final backend later

In the production system, these JSON files will eventually be replaced with a real database
such as MySQL or PostgreSQL.

The UI should therefore treat this structure as if it were a real API-backed database.
-->
