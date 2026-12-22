const paths = {
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.5 15.5 21 21",
  heart:
    "M12 20.5S3.5 15.4 3.5 9.3A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.500 2.300C20.500 15.400 12 20.500 12 20.500Z",
  star: "m12 3 2.700 5.800 6.300.8-4.600 4.400 1.200 6.300L12 17.200 6.400 20.300 7.600 14 3 9.600l6.300-.8L12 3Z",
  dots: "M5 12h.01M12 12h.01M19 12h.01",
  share: "M12 15V3.500M8 7l4-3.800L16 7M6 11H5v10h14V11h-1",
  trash: "M4 6.500h16M9.500 6V4h5v2M6 6.500 7 21h10l1-14.500",
  copy: "M8 8V3.500h12.500V16H16M3.500 8H16v12.500H3.500V8Z",
  plus: "M12 4v16M4 12h16",
};

export type IconName = keyof typeof paths;

export const Icon = ({ name }: { name: IconName }) => (
  <svg
    viewBox="0 0 24 24"
    width="22"
    height="22"
    fill="none"
    stroke="currentColor"
    strokeWidth={name === "dots" ? 3 : 1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={paths[name]} />
  </svg>
);
