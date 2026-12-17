# Smart Campus Connect

Needs Node.js 18+, Python 3.9+ and a running MongoDB (local or Atlas).

## Backend
    cd backend
    npm install
    cp .env.example .env    # edit the secret and admin password
    npm start

## Frontend (second terminal)
    cd frontend
    pip install -r requirements.txt
    streamlit run app.py

## Roles
Everyone registers as a student. Log in as the admin from .env and use the
sidebar to make a user faculty or coordinator (they log in again to see it).

## Limits of this version
No email/push notifications, photo upload or college-email verification.
CGPA is entered by the student and not verified.
