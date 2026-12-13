import { initBagRowTags } from "./bag-row-tags";

const root = document.currentScript?.previousElementSibling as ParentNode | null | undefined;
if (root) initBagRowTags(root);
