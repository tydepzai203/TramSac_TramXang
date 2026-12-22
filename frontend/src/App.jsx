import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Admin from "./pages/Admin";
import SuggestStation from "./pages/SuggestStation";
import StationPage from "./pages/StationPage";
import Favorites from "./pages/Favorites";

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />

          <Route
            path="/admin"
            element={
              <ProtectedRoute roles={["QUAN_TRI_VIEN"]}>
                <Admin />
              </ProtectedRoute>
            }
          />

          <Route path="/tram/:id" element={<StationPage />} />

          <Route
            path="/de-xuat-tram"
            element={
              <ProtectedRoute>
                <SuggestStation />
              </ProtectedRoute>
            }
          />

          <Route
            path="/yeu-thich"
            element={
              <ProtectedRoute>
                <Favorites />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;