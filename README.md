# Facial Recognition Based Attendance System

An automated attendance management system that uses facial recognition technology to identify individuals and record their attendance. The system aims to reduce manual effort, save time, and improve attendance accuracy.

## 📌 Project Overview

The Facial Recognition Based Attendance System is a web-based application developed to automate the traditional attendance process. It uses a camera to detect and recognize registered faces and records attendance digitally.

The application provides an attendance dashboard, employee management, attendance reports, and facial recognition-based attendance tracking.

## ✨ Features

- **Facial Recognition:** Detects and recognizes registered faces using Face API.
- **Automated Attendance:** Records attendance based on facial recognition.
- **Dashboard:** Displays attendance information and statistics.
- **Employee Management:** Manage registered employee information.
- **Attendance Reports:** View and export attendance records.
- **Firebase Integration:** Uses Firebase Authentication and Firestore.
- **Face Recognition Kiosk:** Provides a camera-based attendance interface.
- **Responsive Interface:** User-friendly web application.

## 🛠️ Technologies Used

| Technology | Purpose |
|---|---|
| React.js | Frontend development |
| TypeScript | Application logic and type safety |
| Vite | Development server and build tool |
| Tailwind CSS | UI styling |
| Firebase Authentication | User authentication |
| Firebase Firestore | Database management |
| Face API | Face detection and recognition |
| HTML5 & CSS3 | Web structure and styling |
| JavaScript | Application functionality |

## 📂 Project Structure

```text
facial-recognition-based-attendance-system/
│
├── public/
│   └── models/              # Face recognition models
│
├── src/
│   ├── assets/              # Images and assets
│   ├── components/          # React components
│   ├── context/             # Authentication context
│   ├── hooks/               # Custom React hooks
│   ├── lib/                 # Firebase and utility functions
│   ├── types/               # TypeScript types
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css
│
├── package.json
├── vite.config.ts
├── firebase-applet-config.json
├── .env.example
├── .gitignore
└── README.md
```

## ⚙️ Installation and Setup

Follow these steps to run the project locally.

### 1. Clone the Repository

```bash
git clone https://github.com/Shahariyar-18/facial-recognition-based-attendance-system.git
```

### 2. Navigate to the Project Folder

```bash
cd facial-recognition-based-attendance-system
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Configure Environment Variables

Create a `.env.local` file in the root directory and configure the required environment variables.

Refer to `.env.example` for the available variables.

### 5. Configure Firebase

- Create or access a Firebase project.
- Enable Firebase Authentication.
- Configure the Google sign-in provider if required.
- Set up Firestore Database.
- Configure the required security rules.

### 6. Run the Application

```bash
npm run dev
```

Open your browser and visit:

```text
http://localhost:3000
```

## 📊 Application Modules

1. **Authentication Module:** Handles user sign-in.
2. **Dashboard Module:** Displays attendance statistics.
3. **Employee Module:** Manages employee information.
4. **Face Recognition Module:** Detects and recognizes registered faces.
5. **Attendance Module:** Records and manages attendance.
6. **Reports Module:** Generates attendance reports.
7. **Settings Module:** Manages attendance-related configurations.

## 🚀 Future Scope

- Integration with mobile applications.
- Real-time attendance notifications.
- Advanced face recognition accuracy.
- Liveness detection to prevent photo-based spoofing.
- Advanced analytics and graphical reports.
- Multi-branch attendance management.

## 🔒 Security Note

- Never upload `.env.local` or private credentials to GitHub.
- Configure appropriate Firebase security rules.
- Restrict Firebase API key usage where applicable.
- Protect employee information and facial data.

## 👨‍💻 Developer

**Mahammad Shahariyar Khan**

B.Tech – Computer Science and Engineering (AI & ML)

GitHub: [Shahariyar-18](https://github.com/Shahariyar-18)

## 📄 License

This project is developed for academic and educational purposes.

---

⭐ If you find this project useful, consider giving it a star!
