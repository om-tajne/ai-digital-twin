import { useContext } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";

import Header from "./components/Header";
import Footer from "./components/Footer";
import Payment from "./pages/Payment";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import ParentsOverview from "./pages/ParentsOverview";
import Library from "./pages/Library";
import TestPage from "./pages/TestPage";
import Dashboard from "./pages/Dashboard";
import PDFUpload from "./pages/PDFUpload";
import StudentProfile from "./pages/StudentProfile";
import VivaRoom from "./pages/VivaRoom";
import StudyPlanner from "./pages/StudyPlanner";
import ForgotPassword from "./pages/ForgotPassword";

import { AuthContext } from "./context/AuthContext";
import { AuthProvider } from "./context/AuthProvider";
import ProtectedRoute from "./components/ProtectedRoute";

function AppShell() {
  const { user } = useContext(AuthContext);
  const userScopeKey = String(user?.student_id || user?.id || "anon");

  return (
    <BrowserRouter>
      <Header />

      <Routes key={userScopeKey}>
        <Route path="/" element={<Home />} />

        <Route path="/login" element={<Login />} />

        <Route path="/signup" element={<Signup />} />

        <Route path="/forgotpassword" element={<ForgotPassword />} />

        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />

        <Route path="/library" element={<Library />} />

        <Route path="/test" element={<TestPage />} />

        <Route path="/viva" element={<VivaRoom />} />

        <Route
          path="/study-planner"
          element={
            <ProtectedRoute>
              <StudyPlanner />
            </ProtectedRoute>
          }
        />

        <Route
          path="/parents-dashboard"
          element={
            <ProtectedRoute>
              <ParentsOverview />
            </ProtectedRoute>
          }
        />

        <Route
          path="/upload-pdf"
          element={
            <ProtectedRoute>
              <PDFUpload />
            </ProtectedRoute>
          }
        />

        <Route
          path="/student-profile"
          element={
            <ProtectedRoute>
              <StudentProfile />
            </ProtectedRoute>
          }
        />

        <Route
          path="/payment"
          element={
            <ProtectedRoute>
              <Payment />
            </ProtectedRoute>
          }
        />
      </Routes>

      <Footer />
    </BrowserRouter>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;