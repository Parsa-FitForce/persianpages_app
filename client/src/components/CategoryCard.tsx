import { Link } from 'react-router-dom';
import type { Category } from '../types';
import DirectoryIcon from './DirectoryIcon';
import CategoryIcon from './CategoryIcon';

export default function CategoryCard({ category, countryCode }: { category: Category; countryCode?: string }) {
  const to = countryCode ? `/browse/${countryCode}/category/${category.slug}` : `/search?category=${category.slug}`;
  return (
    <Link to={to} className="directory-panel group flex min-h-24 flex-col justify-between gap-3 p-3 hover:border-primary-400 hover:bg-primary-50 sm:p-4">
      <CategoryIcon slug={category.slug} />
      <span className="flex items-center justify-between gap-2 text-sm font-bold text-ink group-hover:text-primary-800">
        <span>{category.nameFa}</span>
        <DirectoryIcon name="arrow" className="h-4 w-4 shrink-0 text-primary-700" />
      </span>
    </Link>
  );
}
