import type { UserRole } from "../../data/store";

export const ROLE_LABEL: Record<UserRole, string> = {
  user: "Хэрэглэгч",
  scanner: "Шалгагч",
  admin: "Админ",
};

export const ROLE_HINT: Record<UserRole, string> = {
  user: "Тасалбар авч, шууд дамжуулалт үзнэ.",
  scanner: "Мөсөн гулгуурын тасалбар уншуулж, LED дэлгэцийг нээнэ. Админ хэсэгт орохгүй.",
  admin: "Энэ админ хэсгийн бүх зүйлийг харж, өөрчилнө.",
};
