# Last-Mile Delivery Tracker

A simple delivery management API developed for the assignment. It supports customer, delivery agent, and admin accounts along with delivery zones, pricing, order tracking, agent assignment, rescheduling, and notification records.

## Running the Project

### Requirements

* Node.js 20 or later

### Steps

1. Clone or download the project.
2. If you want to change the default port, copy `.env.example` to `.env` and update the required value.
3. Start the server:

```bash
node server.js
```

or:

```bash
npm start
```

No extra packages are required.

The application will run at:

`http://localhost:3000`

### Default Admin Account

```text
Email: admin@lastmile.local
Password: Admin@123
```

It is recommended to change the password after logging in.

---

## Basic Demo Flow

A simple way to test the application is:

1. Login using the admin account.
2. Create a few delivery zones.
3. Add B2B and B2C rate cards for the required routes.
4. Configure COD charges.
5. Create a delivery agent and assign a zone.
6. Register a customer account.
7. Create a delivery quote.
8. Confirm the order.
9. Assign an agent to the order.
10. Login as the agent and update the delivery status.
11. Try a failed delivery and reschedule the order.

For example, two zones can be created as:

```text
Chennai Central
Areas: 600001, 600002

Chennai South
Areas: 600041, 600042
```

You can then create rate cards between these zones for both B2B and B2C orders.

---

## API Endpoints

All protected endpoints require:

```text
Authorization: Bearer <token>
```

### Authentication

* `POST /api/auth/register` — Register a customer.
* `POST /api/auth/login` — Login and get an authentication token.

### Zones

* `GET /api/zones` — View the configured zones.
* `POST /api/zones` — Add a new zone. *(Admin)*
* `PUT /api/zones` — Update a zone. *(Admin)*

Zones contain the areas or pincodes that belong to them.

### Rate Cards

* `GET /api/rate-cards` — View rate cards. *(Admin)*
* `POST /api/rate-cards` — Add a B2B or B2C rate card. *(Admin)*

A rate card contains the pickup zone, delivery zone, order type, base rate, and rate per kilogram.

### COD Settings

* `PUT /api/settings/cod` — Update COD surcharges. *(Admin)*

### Delivery Agents

* `POST /api/agents` — Create a delivery agent. *(Admin)*
* `GET /api/agents` — View delivery agents. *(Admin)*

Agents can have a zone, availability status, and optional location coordinates.

### Orders

* `POST /api/orders/quote` — Calculate the delivery charge without creating an order.
* `POST /api/orders` — Confirm and create an order.
* `GET /api/orders` — View orders.
* `POST /api/orders/:id/assign` — Assign an agent manually or automatically. *(Admin)*
* `POST /api/orders/:id/status` — Update an order's delivery status. *(Agent/Admin)*
* `POST /api/orders/:id/reschedule` — Reschedule a failed delivery. *(Customer/Admin)*

---

## Example Quote

A quote request can look like this:

```json
{
  "pickup_address": "12 Harbour Road, 600001",
  "drop_address": "8 Beach Avenue, 600041",
  "length_cm": 30,
  "breadth_cm": 20,
  "height_cm": 15,
  "actual_weight_kg": 1.5,
  "order_type": "B2C",
  "payment_type": "COD"
}
```

The quote endpoint calculates the expected delivery charge and returns it without saving an order.

---

## How the Price is Calculated

The application first finds the pickup and delivery zones from the addresses provided by the customer.

The zones are maintained by the admin. Each zone can contain areas or pincodes. For example, if `600001` belongs to Chennai Central, an address containing that pincode will be mapped to that zone.

The address is converted to lowercase before checking the configured areas.

After finding both zones, the application calculates the volumetric weight:

```text
Volumetric Weight =
Length × Breadth × Height / 5000
```

The actual weight and volumetric weight are compared. The higher value is used as the billable weight.

The system then looks for a rate card using:

```text
Pickup Zone
Delivery Zone
Order Type
```

B2B and B2C orders use separate rate cards.

The final amount is calculated using the base rate, weight-based charge, and COD surcharge when applicable.

In simple terms:

```text
Delivery Charge
= Base Rate
+ (Billable Weight × Rate per Kg)
+ COD Surcharge
```

The same calculation is used when creating a quote and when confirming an order.

---

## Data Storage

The project uses a local file called:

```text
delivery-data.json
```

It keeps the application data in one place, including:

* Users
* Delivery agents
* Zones
* Rate cards
* COD settings
* Orders
* Tracking events
* Notifications
* Sessions

This keeps the setup simple because there is no need to install or configure a separate database server.

For a larger deployment, the same data could later be moved to a database such as PostgreSQL or MongoDB.

---

## Order Tracking

The current status of an order is stored with the order itself so that it can be displayed quickly.

The application also keeps a separate tracking event whenever the status changes.

For example:

```text
Created
Assigned
Picked Up
Out for Delivery
Delivered
```

Each event contains information such as the time of the update, who made the change, the new status, and an optional note.

Previous tracking events are not removed when a new status is added. This makes it possible to see the complete history of an order.

For example, if an admin changes an order from `Out for Delivery` back to another status, the earlier event is still present in the tracking history.

---

## Delivery Agent Assignment

When an order needs an agent, the system first checks which agents are available.

Agents working in the pickup zone are preferred.

If location coordinates are available for the agents, the application can also compare their approximate distance from the pickup location and use that when selecting an agent.

The admin can also assign an agent manually instead of using automatic assignment.

An agent can have:

* A delivery zone
* Availability status
* Current location
* Assigned orders

The automatic assignment is intended to provide a simple way to select a suitable available agent without requiring the admin to choose one every time.

---

## Failed Deliveries

If a delivery cannot be completed, the agent can update the order with a failed-delivery status and provide a reason.

The failed attempt is saved in the tracking history and the customer can be notified.

The customer or admin can then reschedule the delivery.

When an order is rescheduled:

1. A new tracking event is added.
2. The order is moved back to `Created`.
3. The previous agent assignment is cleared.
4. A new agent can be assigned.

This means the next delivery attempt starts with a fresh assignment while the previous failed attempt remains visible in the order history.

---

## Notifications

The project currently records email and SMS notifications instead of sending real messages.

The notification data contains the information that would normally be sent to the customer along with its delivery status.

The `notify()` function can be connected to an external provider later.

For example, services such as **Twilio** can be used for SMS and **Brevo** can be used for email.

This setup makes it possible to test the notification flow without requiring external services during local development.

---

## System Structure

The main parts of the application are:

```text
Client
   |
   v
API Server
   |
   +---- Authentication
   |
   +---- Zones
   |
   +---- Rate Cards
   |
   +---- Orders
   |
   +---- Agent Assignment
   |
   +---- Tracking
   |
   +---- Notifications
   |
   v
delivery-data.json
```

The main business logic is handled by the API rather than the frontend.

For example, the frontend does not decide the delivery price. It sends the package and address details to the quote endpoint, and the server performs the calculation using the configured zones and rate cards.

This also means that changing a zone or price does not require changing the frontend code.

---

## Main Features

The current application includes:

* Customer registration and login
* Admin authentication
* Role-based access
* Delivery zone management
* Pincode/area-based zone matching
* B2B and B2C pricing
* Volumetric weight calculation
* COD surcharge calculation
* Delivery charge quotes
* Order creation
* Agent creation and management
* Automatic agent assignment
* Manual agent assignment
* Delivery status updates
* Order tracking history
* Failed delivery handling
* Delivery rescheduling
* Email/SMS notification records
* Local JSON-based data storage

---

## Possible Improvements

Some features that could be added later include:

* PostgreSQL or MongoDB
* Actual email and SMS integration
* Live GPS tracking for agents
* Better route and distance calculation
* Agent workload balancing
* Payment gateway integration
* Customer notification preferences
* A more detailed admin dashboard
* Cloud deployment
* Docker-based deployment
* Geocoding for more accurate address-to-zone matching

The current version focuses on the core delivery workflow while keeping the setup simple enough to run locally without additional services.
