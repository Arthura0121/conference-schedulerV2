# Student sessions and roster privacy
Students may be minors. **Get your school's approval before turning on the public roster.**

- **Default: availability only.** `public_roster` is OFF. While OFF, `list_roster()` returns zero rows: no other student's name can be retrieved from any API response.
- **Consent:** an optional, unchecked checkbox ("Allow my display name to appear on the class conference roster.") at booking. Booking works without it. A student can withdraw in My Booking at any time, even during Lockdown (`set_my_roster_consent`, own booking only).
- **Teacher override:** teachers can only **hide / stop hiding** (`admin_set_name_hidden`). Hide always wins over consent. No function lets a teacher set consent, so a teacher cannot publicly expose a name the student did not agree to.
- **A name is public only if:** roster ON **and** student consented **and** not hidden **and** the slot is upcoming and published.
- **Enforced in the database.** `list_roster()` selects the name only when allowed; hidden names never leave the database (nothing is merely concealed by CSS). Private rows return `display_name = null` and the app shows "Reserved — name hidden".
- **Excluded from the public roster:** assignments, emails, Auth IDs, session IDs, booking IDs, and teacher notes. A student can see their own assignment in My conferences.
- **Existing bookings** become private by default (columns default false). **Paper sign-ups** have no booking row and stay anonymous.
- **Realtime** signals carry no personal data (REALTIME.md). Activity records store counts and flags, never names.
- Teachers see the private roster in Bookings. The roster download contains names and assignments. The Schedule export contains only the visible slot times, rooms, periods, and statuses.

## Who can see the roster (read this before turning it on)
English Conferences uses anonymous sessions for students. Every visitor receives an anonymous session, and `list_roster()` answers any signed-in session. So **when the teacher switches the roster ON, the names of consenting students are visible to anyone who opens the site (and the site address is public), not only to classmates.** The checkbox wording says "class conference roster"; the technical audience is wider than that.
What limits the exposure: the switch is OFF by default; only students who tick the consent box appear; the teacher can hide any name; the roster returns nothing during Lockdown, for past or draft appointments, and to calls with no session; nothing but the display name, date, time, period and room is returned.

## Conference history and optional accounts

Students see their own current and past conference records. Guests access them through the browser that made the booking. An optional Google account connects basic identity information and makes the same history available on other devices. Teacher-only booking tools continue to require independent staff authorization. Student assignment titles are used for bookings and history and are kept out of browser draft storage. See [Student accounts and conference history](V5_STUDENT_ACCOUNTS.md).
